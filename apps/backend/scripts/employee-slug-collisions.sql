SELECT a.org_id AS orgId,
       a.id AS employeeId,
       a.slug AS slug,
       b.id AS collidesWithEmployeeId,
       a.archived_at AS archivedAt,
       a.deleted_at AS deletedAt
FROM org_custom_agents a
LEFT JOIN org_custom_agents b ON b.org_id = a.org_id AND b.id = a.slug AND b.id <> a.id
WHERE length(a.slug) = 28
  AND substr(a.slug, 1, 4) = 'cag-'
  AND substr(a.slug, 5) NOT GLOB '*[^0-9a-f]*'
ORDER BY a.org_id, a.id;
