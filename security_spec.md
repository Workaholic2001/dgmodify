# DGMODIFY Portfolio & Admin Panel — Security Specification

## 1. Data Invariants

1. **Admin-Only Writes**: Only the verified bootstrap administrator (`gunarathnad730@gmail.com` with `email_verified == true`) or a UID present in `/admins/{uid}` with `email_verified == true` may create, update, or delete documents in `/projects`, `/services`, `/designItems`, or `/siteSettings/main`.
2. **Draft Confidentiality**: Public visitors may only `get` or `list` documents in `/projects`, `/services`, and `/designItems` where `resource.data.published == true`. Unpublished drafts (`published == false`) are strictly inaccessible to non-admin clients.
3. **Strict Schema & No Shadow Fields**: Every create and update enforces exact allowed keys (`hasAll` + `hasOnly` on create, `affectedKeys().hasOnly(...)` on update), strict types, enum constraints, and bounded string sizes.
4. **Immutable Temporal Audit Fields**: `createdAt` must equal `request.time` on create and remain strictly equal to `resource.data.createdAt` on update. `updatedAt` must equal `request.time` on both create and update.
5. **Path ID Hardening**: All single-document target operations validate document IDs with `isValidId(id)` (`^[a-zA-Z0-9_-]+$`, length `<= 128`). `/siteSettings/{settingsId}` only allows `settingsId == 'main'`.
6. **Zero Client Self-Elevation**: `/admins/{uid}` denies all client `create`, `update`, `delete`, and `list` operations.
7. **Default-Deny Safety Net**: Any unmatched path is denied for both read and write.

## 2. The "Dirty Dozen" Adversarial Payloads

| # | Attack Vector | Target | Expected Result |
|---|---|---|---|
| 1 | Unauthenticated project create | `POST /projects/p1` (no auth) | `PERMISSION_DENIED` |
| 2 | Non-admin authenticated user create | `POST /projects/p1` (signed in as `other@example.com`, verified) | `PERMISSION_DENIED` |
| 3 | Email spoofing (unverified admin email) | `POST /projects/p1` (`gunarathnad730@gmail.com`, `email_verified: false`) | `PERMISSION_DENIED` |
| 4 | Shadow / ghost field injection | `POST /projects/p1` (admin, valid fields + `isFeaturedSecret: true`) | `PERMISSION_DENIED` |
| 5 | Path ID poisoning (oversized / invalid chars) | `POST /projects/bad..id$%` (admin) | `PERMISSION_DENIED` |
| 6 | Client-forged `createdAt` timestamp | `POST /projects/p1` (admin, `createdAt` != `request.time`) | `PERMISSION_DENIED` |
| 7 | Mutating immutable `createdAt` on update | `PATCH /projects/p1` (admin, changing `createdAt`) | `PERMISSION_DENIED` |
| 8 | Value poisoning (invalid category enum) | `PATCH /projects/p1` (admin, `category: "hacking"`) | `PERMISSION_DENIED` |
| 9 | Resource exhaustion (>1500 char description) | `POST /projects/p1` (admin, 5000-char description) | `PERMISSION_DENIED` |
| 10 | Scraping unpublished drafts | `LIST /projects` without `published == true` filter (public visitor) | `PERMISSION_DENIED` |
| 11 | Self-promotion into `/admins/{uid}` | `POST /admins/attackerUid` (`{ role: "admin" }`) | `PERMISSION_DENIED` |
| 12 | Arbitrary `/siteSettings` document creation | `POST /siteSettings/injected` (admin, docId != `main`) | `PERMISSION_DENIED` |
| 13 | Unauthenticated delete or edit of customer review | `DELETE /reviews/rev-1` (no auth) | `PERMISSION_DENIED` |
| 14 | Out-of-bounds rating or oversized review payload | `POST /reviews/rev-bad` (`rating: 99`, 2000-char message) | `PERMISSION_DENIED` |
| 15 | Non-admin upload to `/designMedia/{mediaId}` | `POST /designMedia/m1` (signed in as `visitor@example.com`) | `PERMISSION_DENIED` |
| 16 | Orphaned `designMedia` linked to nonexistent `designItemId` | `POST /designMedia/m-orphan` (admin, `designItemId: "nonexistent"`) | `PERMISSION_DENIED` |
| 17 | Invalid `mediaType` enum or oversized `mediaUrl` (>350000 chars) | `POST /designMedia/m-bad` (admin, `mediaType: "audio"`) | `PERMISSION_DENIED` |
| 18 | Mutating immutable `designItemId` on media update | `PATCH /designMedia/m1` (admin, reparenting `designItemId`) | `PERMISSION_DENIED` |

