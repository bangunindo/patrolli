// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use super::{
    Match, Row, Snapshot, TableRead,
    cell::{KeyOwned, KeyRef},
    index::Index,
};
use ipnet::IpNet;
use std::time::Instant;

pub struct Partition {
    pub key: Box<[KeyOwned]>,
    pub ipv4: usize,
    pub ipv6: usize,
}

impl TableRead {
    pub fn has_partition(&self, key: &[KeyRef<'_>]) -> bool {
        match &self.data {
            Snapshot::Immutable(d) => {
                matches!(&d.index,Index::Prefix(index) if index.set(key).is_some_and(|s|!s.is_empty()))
            }
            Snapshot::Mutable(t) => t.table.has_partition(key),
        }
    }

    pub fn exact(&self, key: &[KeyRef<'_>], net: IpNet) -> Option<Match<'_>> {
        let row = match &self.data {
            Snapshot::Immutable(data) => {
                let Index::Prefix(index) = &data.index else {
                    return None;
                };
                Row::Immutable {
                    data,
                    row: *index.set(key)?.get(&net)?,
                }
            }
            Snapshot::Mutable(t) => Row::Mutable(t.table.get_prefix(key, net)?),
        };
        Some(Match {
            row,
            prefix: Some(net),
        })
    }

    pub fn partitions(
        &self,
        skip: usize,
        limit: usize,
        deadline: Instant,
    ) -> (Vec<Partition>, bool) {
        let mut parts = Vec::new();
        let mut visit = |key: &[KeyOwned], ipv4, ipv6| {
            if parts.len() >= limit || Instant::now() >= deadline {
                return false;
            }
            parts.push(Partition {
                key: key.into(),
                ipv4,
                ipv6,
            });
            true
        };
        let complete = match &self.data {
            Snapshot::Mutable(t) => t.table.inspect_partitions(skip, deadline, &mut visit),
            Snapshot::Immutable(data) => {
                let Index::Prefix(index) = &data.index else {
                    return (parts, true);
                };
                index
                    .keys
                    .iter()
                    .zip(&index.sets)
                    .skip(skip)
                    .all(|(key, set)| {
                        let (v4, v6) = set.counts();
                        set.is_empty() || visit(key, v4, v6)
                    })
            }
        };
        (parts, complete)
    }

    /// A bounded window over the index (one entry per prefix, even when row
    /// storage is deduplicated). Mutable offsets are best effort across writes.
    pub fn window(
        &self,
        within: Option<(&[KeyRef<'_>], IpNet)>,
        mut skip: usize,
        limit: usize,
        deadline: Instant,
    ) -> (Vec<Match<'_>>, bool) {
        let mut rows = Vec::new();
        if Instant::now() >= deadline {
            return (rows, false);
        }
        let mut push = |row, prefix| {
            if Instant::now() >= deadline || rows.len() >= limit {
                return false;
            }
            rows.push(Match { row, prefix });
            true
        };
        let complete = match &self.data {
            Snapshot::Mutable(t) => {
                t.table
                    .inspect_rows(within, skip, deadline, &mut |row, net| {
                        if Instant::now() >= deadline || rows.len() >= limit {
                            return false;
                        }
                        rows.push(Match {
                            row: Row::Mutable(row.clone()),
                            prefix: net,
                        });
                        true
                    })
            }
            Snapshot::Immutable(data) => match &data.index {
                Index::Hash(_) => (skip.min(data.rows())..data.rows()).all(|row| {
                    push(
                        Row::Immutable {
                            data,
                            row: row as u32,
                        },
                        None,
                    )
                }),
                Index::Prefix(index) => {
                    if let Some((key, net)) = within {
                        index.set(key).is_none_or(|set| {
                            for (n, r) in set.descendants(net).filter(|(n, _)| *n != net) {
                                if Instant::now() >= deadline {
                                    return false;
                                }
                                if skip > 0 {
                                    skip -= 1;
                                    continue;
                                }
                                if !push(Row::Immutable { data, row: *r }, Some(n)) {
                                    return false;
                                }
                            }
                            true
                        })
                    } else {
                        let mut complete = true;
                        'sets: for set in &index.sets {
                            if Instant::now() >= deadline {
                                complete = false;
                                break;
                            }
                            if skip >= set.len() {
                                skip -= set.len();
                                continue;
                            }
                            for (n, r) in set.iter() {
                                if Instant::now() >= deadline {
                                    complete = false;
                                    break 'sets;
                                }
                                if skip > 0 {
                                    skip -= 1;
                                    continue;
                                }
                                if !push(Row::Immutable { data, row: *r }, Some(n)) {
                                    complete = false;
                                    break 'sets;
                                }
                            }
                        }
                        complete
                    }
                }
            },
        };
        (rows, complete)
    }
}
