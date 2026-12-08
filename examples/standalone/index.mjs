import { SponsorOS, createLocalSigner } from "@sponsoros/pharos";

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error("Set " + name + " before running the example.");
  return value;
}

try {
  const sponsor = new SponsorOS({
    baseUrl: required("SPONSOROS_BASE_URL"),
    projectId: required("SPONSOROS_PROJECT_ID"),
    apiKey: required("SPONSOROS_API_KEY"),
    network: "pharos-atlantic",
    sponsorAddress: process.env.SPONSOROS_SPONSOR_ADDRESS,
  });
  if (process.argv.includes("--check-install")) {
    console.log("Loaded @sponsoros/pharos for " + sponsor.network + ".");
  } else if (process.argv.includes("--check-service")) {
    console.log(JSON.stringify(await sponsor.getQuota(), null, 2));
  } else {
    const account = createLocalSigner(required("ATLANTIC_SENDER_PRIVATE_KEY"));
    const transaction = { to: required("SPONSOROS_REFERENCE_APP"), data: required("SPONSOROS_CALLDATA"), value: "0" };
    const eligibility = await sponsor.checkEligibility({ account, transaction });
    console.log(JSON.stringify(eligibility, null, 2));
    if (!eligibility.eligible) process.exitCode = 2;
    else {
      const queued = await sponsor.sponsor({ account, transaction, idempotencyKey: required("SPONSOROS_IDEMPOTENCY_KEY") });
      const result = await sponsor.waitForConfirmation(queued.id);
      console.log(JSON.stringify(result, null, 2));
      if (result.status !== "confirmed") process.exitCode = 3;
    }
  }
} catch (error) {
  console.error(error.code || error.name, error.message);
  process.exitCode = 1;
}
