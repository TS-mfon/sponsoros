# @sponsoros/pharos

TypeScript SDK for native Pharos Atlantic sponsorship using SponsorOS. Initialize `SponsorOS` with a project API key and pass an original sender signer that supports the native digest. The client verifies the prepared call, attaches the signature, submits through the project service and reads confirmed receipt evidence.

Pack from the SponsorOS workspace with `npm run sdk:pack` and install the tarball in your Node application. Use `checkEligibility`, `sponsor`, `getQuota` and `getTransaction` to build a server-side integration.
