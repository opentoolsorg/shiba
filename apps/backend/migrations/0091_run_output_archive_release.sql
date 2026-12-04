-- A run that ends in error, cancellation or abort can never commit its archive.
-- released_at marks that reservation as no longer counting toward owner/room
-- capacity while its row (and the room-local output) stays readable until the
-- original lease expires. Unknown outcomes and manual revocation never set it.
ALTER TABLE run_output_archive_reservations ADD COLUMN released_at INTEGER;
