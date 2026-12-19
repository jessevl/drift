# Workspaces and accounts

Lifecycle endpoints of `internal/workspaces` (`lifecycle.go`). All need a signed-in user.

| Endpoint | Body | Answer |
| --- | --- | --- |
| `GET /api/workspaces/{workspaceId}/members` | | Every member with their user, owner first, then admins, then members (any member may ask) |
| `POST /api/workspaces/{workspaceId}/transfer` | `{user}` | `200 {owner}`; owner only |
| `DELETE /api/workspaces/{workspaceId}` | `{name}` | `204`; owner only |
| `DELETE /api/account` | `{password}` | `204`; the signed-in user |

**Transfer.** The target must be an admin of the workspace (`400` otherwise, also for a personal workspace, for a plain member, for someone outside and for the owner themselves). One transaction makes the target the owner (`workspaces.owner` and the membership role) and the previous owner an admin. Non-owners get `403`.

**Delete a workspace.** `name` must equal the workspace's name exactly (`400` otherwise); a personal workspace cannot be deleted this way (`400`). The delete runs through the record delete hooks in one transaction: memberships, then every item with its dependents (rows of bases and tasks, versions, links, shares, albums), then the workspace's blob rows. The stored bytes of blobs no other workspace uses are removed by `gc` jobs queued in the same transaction (see [blobs.md](blobs.md)). Other members see the workspace vanish the next time their workspace list loads. Non-owners get `403`.

**Delete the account.** The password is checked again (`400` when wrong). Workspaces the user owns are listed first: if any has other members the answer is `409` and nothing changes, with the body

```json
{"status": 409, "message": "Transfer or delete the workspaces you share with other people first.", "workspaces": [{"id": "...", "name": "Studio", "personal": false, "others": 2}]}
```

`personal` marks the user's own personal workspace, which cannot be handed on: its other members must be removed first. Otherwise one transaction deletes every workspace the user owns (the personal one included, with all its content), ends the memberships in other people's workspaces, and deletes the user. Items the user made in other workspaces stay; their `createdBy` and `updatedBy` become empty.

**Owner and superuser.** Standalone only; under Yard the superuser is a separate account that Yard switches on and off ([suite-accounts.md](suite-accounts.md)). `users.owner` marks the first user, whoever they are: the person Yard's claim creates, the first sign-up, or the user `DRIFT_ADMIN_EMAIL` creates. The field is hidden: it is never returned and non-superusers cannot set it. After every save of the owner, whatever path (settings, claim, reset, PocketBase's e-mail change), one `_superusers` record gets the owner's e-mail and password hash, so the owner signs in to `/_/` with their own credentials. A start creates that superuser if none has the owner's e-mail; a superuser that exists is never changed at start, so a password set with `superuser upsert` survives restarts; saves of other users touch no superuser, and a superuser that already has the owner's new e-mail is adopted rather than duplicated.

**No e-mail reset.** `request-password-reset` and `confirm-password-reset` answer `404` on every auth collection. Passwords are reset by Yard or `DRIFT_RESET_ADMIN_PASSWORD` (see [setup.md](setup.md#recovery)); a signed-in user changes their own in Settings (`PATCH /api/collections/users/records/{id}` with `oldPassword`). Passwords are 8 characters to 71 bytes (PocketBase's own limit; a multibyte character counts for each of its bytes).

**Account e-mails.** The users collection's verify and confirm-new-address templates link to `{APP_URL}/verify-email` and `/confirm-email-change` with `?token=` (a template an operator has edited is left alone; the reset-password template is unused). `{APP_URL}` is `DRIFT_PUBLIC_URL`, applied at start-up. SMTP itself is configured in PocketBase's settings (`/_/`, needs `DRIFT_ALLOW_ADMIN_UI=true`).
