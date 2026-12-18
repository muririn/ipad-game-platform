# Trial deployment and QA binding (local/read-only, #239)

Run through the existing Vitest suite. No workflow, Sites credentials,
authorized adapter, URLs, browser capability or external calls are supplied.
This is only the decision/gate and synthetic fixtures.

Compare the stable **title registry key → site identity**, owner-visible
metadata before and after the read, exact intended saved revision, successful
publish ID, separately observed live pointer and exact QA version/commit/level.
The saved/latest version and any successful historic deployment are not proof
of current delivery. A signed URL, HTTP 200, or an ordinary cached document
is insufficient.

The application boundary must call evaluateAuthenticatedTrial; the inner
evaluateTrial is a pure facts comparator, NOT an authorization check.
The trusted reader maps owner-approved evidence into the separately supplied
attestation; never deserialize that argument from user input, raw provider
payload fields or a QA claim. Authorized current-pointer and independently
approved authenticated served-artifact evidence are distinct. For the latter,
an approved reader must establish a fresh non-cached current artifact binding
to the owner-only Site/deployment. If either method is unavailable or
unconfirmed, return HOLD. Allow-listed atom fields and bounded result never
include signed URLs, cookies, authorization or raw provider responses.
A Chromium fixture pass can pre-date deployment and is never upgraded to Safari
or home-screen device. Device QA must name the exact successful deployment,
occur no earlier than its independently attested completion time, and cannot
precede that live deployment. Provider revisions that claim an update after
their actual observation time are invalid.

Actual Windward / 空席 comparison and positive hosted publication are still
unverified by this change. A future operator may run the comparison only
against existing authorized read evidence; do not request broader access
or automate sending or publishing.
