import { SponsorOS, SponsorOSError, createLocalSigner } from "@sponsoros/pharos";

function required(name) {
  const value = process.env[name];
  if (!value) throw new SponsorOSError("INVALID_CONFIGURATION", "Set " + name + " in the server environment.");
  return value;
}

async function send(sponsor) {
  const account = createLocalSigner(required("ATLANTIC_SENDER_PRIVATE_KEY"));
  const transaction = { to: required("SPONSOROS_REFERENCE_APP"), data: required("SPONSOROS_CALLDATA"), value: "0" };
  const idempotencyKey = required("SPONSOROS_IDEMPOTENCY_KEY");
  const eligibility = await sponsor.sponsorship.check({ sender: account.address, transaction });
  console.log(JSON.stringify(eligibility, null, 2));
  if (!eligibility.eligible) {
    process.exitCode = 2;
    return;
  }
  const submitted = await sponsor.sponsorship.send({ account, transaction, idempotencyKey });
  const result = await sponsor.requests.wait(submitted.id);
  console.log(JSON.stringify(result, null, 2));
  if (result.status !== "confirmed") process.exitCode = 3;
}

async function run() {
  const [mode, ...rest] = process.argv.slice(2);
  if (rest.length || ![undefined, "--check-install", "--check-service", "--send"].includes(mode)) {
    throw new SponsorOSError("INVALID_ARGUMENT", "Use --check-install, --check-service or --send.");
  }
  if (mode === "--check-install") {
    console.log("Loaded @sponsoros/pharos for pharos-atlantic.");
    return;
  }

  const sponsor = new SponsorOS({
    projectId: required("SPONSOROS_PROJECT_ID"),
    apiKey: required("SPONSOROS_API_KEY"),
    baseUrl: process.env.SPONSOROS_BASE_URL || undefined,
    sponsorAddress: process.env.SPONSOROS_SPONSOR_ADDRESS || undefined,
  });
  if (mode === "--send") return send(sponsor);
  if (mode === "--check-service") {
    console.log(JSON.stringify(await sponsor.quotas.get(), null, 2));
    return;
  }
  const { id, name, activeVersion } = await sponsor.project.get();
  console.log(JSON.stringify({ id, name, activeVersion }, null, 2));
}

try {
  await run();
} catch (error) {
  const requestId = error instanceof SponsorOSError ? error.details?.requestId : undefined;
  const result = error instanceof SponsorOSError
    ? { code: error.code, status: error.status, message: error.message,
        requestId: typeof requestId === "string" && /^[a-z0-9_-]{1,96}$/i.test(requestId) ? requestId : undefined }
    : { code: "EXAMPLE_FAILED", message: "The example could not complete the request." };
  console.error(JSON.stringify(result));
  process.exitCode = 1;
}
