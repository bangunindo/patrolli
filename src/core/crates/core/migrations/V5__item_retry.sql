-- How a monitor item retries a failed check (config::item::Retry as JSON).
-- NULL on an item that is not derived from a template item is the defaults;
-- on a derived item it inherits the template item's, as a whole.
ALTER TABLE items
    ADD COLUMN retry JSONB;
