// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use super::{Bearer, item_stats};
use anyhow::{Result, ensure};
use bytes::Bytes;
use futures::{Stream, StreamExt, stream};
use patrolli::cache::item::ip_stats::{Entry, Snapshot};
use patrolli::{cache, common};
use patrolli_proto::v1::inter_cluster_service_client::InterClusterServiceClient;
use patrolli_proto::v1::{ItemIpStatsEntry, ItemIpStatsRequest, ItemIpStatsResponse};
use std::net::IpAddr;
use tonic::transport::Channel;
use tonic::{Request, Status};
use uuid::Uuid;

const CHUNK: usize = 1024;

pub(super) fn local(cache: &cache::Cache, id: Uuid) -> Option<Snapshot> {
    let (mut found, _) = item_stats::gather(cache, &[id]);
    found.pop()?.1.ip_snapshot(common::now().timestamp_millis())
}

pub(super) fn chunks(
    stats: Option<Snapshot>,
) -> impl Stream<Item = Result<ItemIpStatsResponse, Status>> {
    stream::iter(stats.into_iter().flat_map(|stats| {
        let header = ItemIpStatsResponse {
            total_evictions: stats.total_evictions,
            total_records_without_ip: stats.total_records_without_ip,
            ..Default::default()
        };
        let mut entries = stats.entries.into_iter().map(|(ip, e)| ItemIpStatsEntry {
            ip: match ip {
                IpAddr::V4(v) => Bytes::copy_from_slice(&v.octets()),
                IpAddr::V6(v) => Bytes::copy_from_slice(&v.octets()),
            },
            first_seen_unix_ms: e.first_seen_ms,
            last_seen_unix_ms: e.last_seen_ms,
            total_records: e.total_records,
        });
        std::iter::once(Ok(header)).chain(std::iter::from_fn(move || {
            let entries: Vec<_> = entries.by_ref().take(CHUNK).collect();
            (!entries.is_empty()).then_some(Ok(ItemIpStatsResponse {
                entries,
                ..Default::default()
            }))
        }))
    }))
}

async fn collect(
    mut stream: impl Stream<Item = Result<ItemIpStatsResponse, Status>> + Unpin,
) -> Result<Option<Snapshot>> {
    let Some(header) = stream.next().await.transpose()? else {
        return Ok(None);
    };
    ensure!(header.entries.is_empty(), "missing IP stats header");
    let mut stats = Snapshot {
        total_evictions: header.total_evictions,
        total_records_without_ip: header.total_records_without_ip,
        ..Default::default()
    };
    while let Some(chunk) = stream.next().await {
        let chunk = chunk?;
        ensure!(
            !chunk.entries.is_empty()
                && chunk.entries.len() <= CHUNK
                && stats.entries.len() + chunk.entries.len() <= 100_000,
            "invalid IP stats chunk"
        );
        for e in chunk.entries {
            let ip = match e.ip.len() {
                4 => IpAddr::from(<[u8; 4]>::try_from(&e.ip[..])?),
                16 => IpAddr::from(<[u8; 16]>::try_from(&e.ip[..])?).to_canonical(),
                _ => anyhow::bail!("invalid IP address"),
            };
            ensure!(
                e.first_seen_unix_ms <= e.last_seen_unix_ms
                    && chrono::DateTime::from_timestamp_millis(e.first_seen_unix_ms).is_some()
                    && chrono::DateTime::from_timestamp_millis(e.last_seen_unix_ms).is_some(),
                "invalid IP timestamps"
            );
            let old = stats.entries.insert(
                ip,
                Entry {
                    first_seen_ms: e.first_seen_unix_ms,
                    last_seen_ms: e.last_seen_unix_ms,
                    total_records: e.total_records,
                },
            );
            ensure!(old.is_none(), "duplicate IP entry");
        }
    }
    Ok(Some(stats))
}

pub(super) async fn peer(transport: Channel, bearer: Bearer, id: Uuid) -> Result<Option<Snapshot>> {
    let mut request = Request::new(ItemIpStatsRequest {
        item_id: Bytes::copy_from_slice(id.as_bytes()),
    });
    bearer.apply(&mut request);
    let response = InterClusterServiceClient::new(transport)
        .get_item_ip_stats(request)
        .await?;
    collect(response.into_inner()).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn ip_stats_stream_round_trip_and_failure() {
        assert_eq!(collect(chunks(None)).await.unwrap(), None);
        let mut s = Snapshot {
            total_evictions: 9,
            total_records_without_ip: 2,
            ..Default::default()
        };
        let e = Entry {
            first_seen_ms: 10,
            last_seen_ms: 40,
            total_records: 8,
        };
        for i in 0..CHUNK {
            s.entries
                .insert(std::net::Ipv4Addr::from(i as u32).into(), e);
        }
        s.entries.insert("2001:db8::1".parse().unwrap(), e);
        let parts = chunks(Some(s)).collect::<Vec<_>>().await;
        assert_eq!(parts.len(), 3);
        let s = collect(stream::iter(parts)).await.unwrap().unwrap();
        assert_eq!(s.entries.len(), CHUNK + 1);
        assert_eq!(s.entries[&"2001:db8::1".parse::<IpAddr>().unwrap()], e);
        assert_eq!((s.total_evictions, s.total_records_without_ip), (9, 2));
        let broken = chunks(Some(s)).chain(stream::iter([Err(Status::unavailable("lost"))]));
        assert!(collect(broken).await.is_err());
    }
}
