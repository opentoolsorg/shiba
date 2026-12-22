/** The name that a person chose, for the one verified account behind this address. */
export const teamDisplayNameSql = (userId: string): string => `(SELECT MIN(u.name) FROM shiba_auth_account_policy p JOIN "user" u ON u.id=p.account_id
    WHERE p.email=${userId} AND lower(u.email)=${userId} AND u.emailVerified=1 HAVING COUNT(*)=1)`;
