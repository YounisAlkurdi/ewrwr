# Security Specification — Sifr Manhwa Studio (Firestore)

## 1. Data Invariants
1. Every `/users/{userId}` document belongs strictly to `request.auth.uid == userId` and isolates private PII (`email`). No `list` query is allowed on `/users`.
2. Every `/projects/{projectId}` document belongs to an authenticated, email-verified user (`ownerId == request.auth.uid`), with immutable `id`, `ownerId`, and `createdAt`, and server-enforced timestamps (`request.time`).
3. Every subcollection document under `/projects/{projectId}` (`bibles/{bibleId}`, `chapters/{chapterId}`, `snapshots/{snapshotId}`) enforces the Master Gate: parent `/projects/{projectId}` MUST exist and have `ownerId == request.auth.uid` on single-doc `get`, `create`, `update`, and `delete`.
4. Every `allow list` rule explicitly enforces `resource.data.ownerId == request.auth.uid` (never delegating security to client queries).
5. All document IDs (`userId`, `projectId`, `bibleId`, `chapterId`, `snapshotId`) must match `^[a-zA-Z0-9_\-]+$` with length `<= 128`.
6. Inline base64 data URIs are stripped client-side before sync; URL fields are bounded (`<= 1024` chars) and list sizes are strictly capped (`<= 80` characters, `<= 160` panels, etc.).
7. No ghost/shadow fields are allowed (`keys().hasAll(...) && keys().hasOnly(...)` on create, `diff().affectedKeys().hasOnly(...)` on update).

## 2. "Dirty Dozen" Attack Payloads (All Expected: PERMISSION_DENIED)
1. **Unauthenticated read/write** to `/projects/p1` with `auth: null`.
2. **Cross-user read** of `/users/victimUid` by `attackerUid`.
3. **Cross-user project create** spoofing `ownerId: "victimUid"` while signed in as `attackerUid`.
4. **Unverified email write** (`email_verified: false`) creating `/projects/p1`.
5. **ID poisoning** creating `/projects/` with a 200-char or slash/space-containing ID.
6. **Shadow field injection** on create adding `{ isAdmin: true }` to `/projects/p1`.
7. **Owner hijack on update** changing `ownerId` from `userA` to `userB` on `/projects/p1`.
8. **CreatedAt tampering** submitting a client-supplied timestamp instead of `request.time`.
9. **Orphaned chapter create** under a non-existent `/projects/missing/chapters/ch1`.
10. **Cross-user subcollection write** creating `/projects/userAProject/chapters/ch1` as `userB`.
11. **Value poisoning** updating `title` to a non-string (`12345`) or >200-char string.
12. **Blanket list scraping** querying `/projects` without `where('ownerId', '==', uid)`.
