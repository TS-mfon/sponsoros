# SponsorOS production walkthrough

1. Create an account on the Vercel site with your email and a personal password. Open SponsorHub, create a project and register its dApp URL.
2. In SponsorFlow, enter the allowed wallets, call target and function selector. Set the transaction, gas and spend limits. Save a policy version.
3. Activate the version once your project has a funded Atlantic sponsor. Confirm the on-chain publication and inspect the remaining allowance in QuotaGuard.
4. Issue a scoped API key in SponsorHub and load it in a trusted server or the CLI.
5. In SponsorSim, check the actual call and sender. Inspect the decision and gas estimate before sending.
6. Submit the signed native transaction using SponsorKit or the CLI. Follow its explorer link from SponsorWatch and inspect settlement evidence and remaining allowance.
7. Revoke the verification key when finished.
