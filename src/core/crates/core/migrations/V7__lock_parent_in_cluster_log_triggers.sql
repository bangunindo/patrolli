-- Child triggers that read a parent row (`hosts` or `host_endpoints`) to
-- decide which node's `cluster_logs` to write to must lock that parent row
-- `FOR SHARE`. Without it, Postgres MVCC lets an `UPDATE hosts SET monitored_by`
-- (or `adm_status = 1`, which takes `FOR NO KEY UPDATE`) commit concurrently
-- with a child `INSERT` (whose FK only takes `FOR KEY SHARE`): the parent's
-- trigger misses the uncommitted child, and the child's trigger reads the
-- pre-update parent and logs nothing (or logs to the old node).
--
-- Locking by primary key before checking `adm_status = 1` ensures Postgres
-- re-reads the committed parent row after waiting, including `0 -> 1` flips.

CREATE OR REPLACE FUNCTION log_endpoint_cluster_changes()
    RETURNS TRIGGER AS
$$
DECLARE
    host_rec hosts%ROWTYPE;
BEGIN
    IF TG_OP = 'INSERT' OR TG_OP = 'UPDATE' THEN
        SELECT * INTO host_rec FROM hosts WHERE host_id = NEW.host_id FOR SHARE;
    ELSE
        SELECT * INTO host_rec FROM hosts WHERE host_id = OLD.host_id FOR SHARE;
    END IF;
    IF NOT FOUND OR host_rec.adm_status <> 1 THEN
        RETURN NULL;
    END IF;

    IF TG_OP = 'DELETE' AND host_rec.monitored_by IS NOT NULL AND OLD.adm_status = 1 THEN
        PERFORM log_endpoint_cache_operation(host_rec.monitored_by, OLD.endpoint_id, 2, false);
        RETURN OLD;
    END IF;

    IF TG_OP = 'INSERT' AND host_rec.monitored_by IS NOT NULL AND NEW.adm_status = 1 THEN
        PERFORM log_endpoint_cache_operation(host_rec.monitored_by, NEW.endpoint_id, 1, false);
        RETURN NEW;
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF OLD.adm_status IS DISTINCT FROM NEW.adm_status THEN
            IF NEW.adm_status = 1 THEN
                PERFORM log_listener_endpoint_1_cache_operation(NEW.endpoint_id, 1);
            ELSIF OLD.adm_status = 1 THEN
                PERFORM log_listener_endpoint_1_cache_operation(NEW.endpoint_id, 2);
            END IF;
        ELSIF NEW.adm_status = 1
            AND (OLD.config -> 'address') IS DISTINCT FROM (NEW.config -> 'address') THEN
            PERFORM log_listener_endpoint_1_cache_operation(NEW.endpoint_id, 1);
        END IF;

        IF OLD.adm_status IS DISTINCT FROM NEW.adm_status AND host_rec.monitored_by IS NOT NULL THEN
            IF NEW.adm_status = 1 THEN
                PERFORM log_endpoint_cache_operation(host_rec.monitored_by, NEW.endpoint_id, 1, true);
            ELSE
                PERFORM log_endpoint_cache_operation(host_rec.monitored_by, NEW.endpoint_id, 2, true);
            END IF;
            RETURN NEW;
        END IF;

        IF host_rec.monitored_by IS NOT NULL AND NEW.adm_status = 1 THEN
            PERFORM log_endpoint_cache_operation(host_rec.monitored_by, NEW.endpoint_id, 1, false);
            RETURN NEW;
        END IF;
    END IF;

    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION item_active_host(
    p_endpoint_id UUID,
    p_host_template_id UUID,
    OUT o_host_id UUID,
    OUT o_monitored_by UUID
) AS
$$
DECLARE
    v_host_id    UUID;
    v_adm_status SMALLINT;
BEGIN
    IF p_endpoint_id IS NOT NULL THEN
        SELECT host_id, adm_status
        INTO v_host_id, v_adm_status
        FROM host_endpoints
        WHERE endpoint_id = p_endpoint_id
        FOR SHARE;

        IF NOT FOUND OR v_adm_status <> 1 THEN
            RETURN;
        END IF;

        SELECT host_id, monitored_by, adm_status
        INTO o_host_id, o_monitored_by, v_adm_status
        FROM hosts
        WHERE host_id = v_host_id
        FOR SHARE;

        IF NOT FOUND OR v_adm_status <> 1 THEN
            o_host_id := NULL;
            o_monitored_by := NULL;
        END IF;
    ELSE
        SELECT host_id
        INTO v_host_id
        FROM host_templates
        WHERE host_template_id = p_host_template_id;

        IF NOT FOUND OR v_host_id IS NULL THEN
            RETURN;
        END IF;

        SELECT host_id, monitored_by, adm_status
        INTO o_host_id, o_monitored_by, v_adm_status
        FROM hosts
        WHERE host_id = v_host_id
        FOR SHARE;

        IF NOT FOUND OR v_adm_status <> 1 THEN
            o_host_id := NULL;
            o_monitored_by := NULL;
        END IF;
    END IF;
END;
$$ LANGUAGE plpgsql;
