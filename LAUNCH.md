# Free launch readiness

Reviewed November 28, 2026. This is a small community launch with free-service availability limits, not an always-on hosting guarantee.

## Hosting and operations

- Keep the existing Free Render web service and existing Supabase project. No extra database, paid worker, disk, domain, or email provider is required for the initial test group.
- Render sleeps after 15 minutes without traffic; the next visit can take about a minute to wake it. Do not add artificial keep-alive polling to avoid the free-tier behavior.
- The Windows scheduled worker runs every five minutes while this PC is awake, online, and signed in. It processes uploads and cleanup. A sleeping/offline PC delays those jobs, including audio retention cleanup.
- Gmail custom SMTP handles Supabase signup/reset messages. The local worker handles quiz notifications separately; these remain disabled.
- Render usage and spend limits: https://dashboard.render.com/billing#included-usage. Supabase usage: https://supabase.com/dashboard/project/luvpypdggciojaotiuec/settings/billing.

## Verified

- Recent local worker cycles exited successfully; database has no stale working jobs.
- Two audio conversions and associated cleanup jobs completed. Audio bucket is private.
- Existing isolated suite: 38 passing tests, including full grading lifecycle, private answers, host access, retention, and embedded database restore.
- User verified live signup and confirmation; Gmail delivered to spam. Inbox delivery to other users is not guaranteed.
- Search change uses metadata-only yt-dlp results instead of extracting every video's player/formats. Local real-network search returned three matches in about three seconds. Render deployment eb6a1b3 is live; /api/health returned 200, and authenticated hosted search returned three results for Daft Punk Get Lucky. No recording was added and no quiz was published in that verification.
- Startup configuration now matches next start; unused standalone output setting removed.

## Required before inviting the full group

1. Deployment, health, and authenticated search passed. Automatic delivery did not pick up the pushed commits despite the configured checksPass setting; user manually deployed latest commit. Investigate the GitHub-to-Render connection before relying on automatic releases. Cloud YouTube requests can still fail for individual recordings; direct links or authorized audio uploads are fallback paths.
2. Complete one hosted quiz on desktop and phone: create draft, import audio, wait for worker, preview, publish, submit as player, grade as host, release results. Audio upload testing is deferred at the user's request; do not treat it as a launch blocker or mark it passed. Check that a player cannot open host-only pages or see answers before release.
3. Check password reset with an email account controlled by the tester. Do not send messages to other people as part of automated verification.
4. At the owner's request, the three old email jobs (two digests and one results announcement) were completed as skipped with a diagnostic note and no send. Notifications remain disabled. This backlog is no longer a launch blocker.
5. Backup and isolated application/auth-record restore passed November 28. PostgreSQL 17.12 portable binaries are in ignored `.tools/pg17`; vendor SHA-256 was verified. Windows: run `powershell -NoProfile -File scripts/backup.ps1` (portable path discovered automatically), then `node scripts/restore-drill.mjs backups/<file>.dump`. The drill creates a new loopback-only password-protected cluster and stops it afterward; it never accepts a live database URL. Restored counts matched production: two profiles/accounts, two quizzes, one clip, one submission, three grades, 11 jobs, and grade sum 2.50. All foreign keys validated. The dump includes managed schemas but this drill restores only auth records and public app data; running Supabase Auth/Storage/platform recovery still needs a compatible Supabase stack. Private backup and drill reports remain under ignored `backups/`. Off-device encrypted backup placement is pending. Never restore over the live project or permanently archive temporary audio.
6. Agree who keeps the worker PC on during upload preparation and the seven-day cleanup period. A dedicated always-on worker can be added later if delays become unacceptable.

## Security review

Supabase advisory returned no critical findings. The 14 RLS-without-policy informational entries are intentional: app tables are server-only with browser roles revoked. Do not add permissive policies to silence them. Leaked-password protection is disabled and requires Supabase Pro; keep Free for now. References:

- https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy
- https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection
- https://render.com/docs/free

## Before each quiz

Backup policy: the private on-PC backup is sufficient for the current test launch. Off-device encrypted copies are recommended for recovery from PC loss, but are not a launch blocker. Dumps include account records and password hashes, so keep them private and out of Git/public sharing.

- Confirm the worker log has a recent successful cycle and Host studio has no failed audio or deletion jobs.
- Preview every clip on the live site, including a phone.
- Check release time, deadline, timezone, answers, and points before publishing.
- Confirm backup freshness and remaining Supabase storage. Do not enable notification sending until the backlog review above is complete.
