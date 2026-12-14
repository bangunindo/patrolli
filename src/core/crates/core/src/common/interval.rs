// SPDX-FileCopyrightText: 2026 PT Bangunindo Teknusa Jaya
//
// SPDX-License-Identifier: AGPL-3.0-only

use std::time::Duration;
use tokio::sync::watch;

/// One subscriber per periodic task. Changes reschedule the pending sleep;
/// dropping the controller (e.g. during shutdown) freezes the last period.
#[derive(Clone)]
pub struct Interval(watch::Receiver<Duration>);

impl Interval {
    pub fn channel(period: Duration) -> (watch::Sender<Duration>, Self) {
        let (tx, rx) = watch::channel(period);
        (tx, Self(rx))
    }

    pub async fn tick(&mut self) {
        let start = tokio::time::Instant::now();
        loop {
            let period = *self.0.borrow_and_update();
            tokio::select! {
                _ = tokio::time::sleep(period.saturating_sub(start.elapsed())) => return,
                Ok(()) = self.0.changed() => {}
            }
        }
    }
}

impl From<Duration> for Interval {
    fn from(period: Duration) -> Self {
        Self::channel(period).1
    }
}
