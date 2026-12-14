-- A beat promises the next one under the policy in force when it was
-- written. NULL means the writer predates live heartbeat configuration.
ALTER TABLE cluster_nodes
    ADD COLUMN heartbeat_stale_after BIGINT,
    ADD COLUMN heartbeat_timeout BIGINT;

ALTER TABLE cluster_standby_nodes ADD COLUMN heartbeat_timeout BIGINT;
