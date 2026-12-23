// What three clouds ask, from their own public price lists: US dollars, without tax, in the eastern US.
// When you change a number, change the date too. test/site.test.mjs does the sums again.
export const CHECKED = "2026-12-23";

/** machine: for an hour of one processor, and of one GB of memory. files: for sending a GB, and for one request. */
export const CLOUDS = [
  {
    id: "aws",
    name: "AWS",
    region: "us-east-1",
    machine: { service: "Fargate, ARM", cpu: 0.03238, memory: 0.00356, source: "https://aws.amazon.com/fargate/pricing/" },
    files: { service: "S3", gb: 0.09, free: 100, request: 0.0000004, source: "https://aws.amazon.com/s3/pricing/" },
  },
  {
    id: "azure",
    name: "Azure",
    region: "East US",
    machine: { service: "Container Instances", cpu: 0.0405, memory: 0.00445, source: "https://azure.microsoft.com/en-us/pricing/details/container-instances/" },
    files: { service: "Blob Storage", gb: 0.087, free: 100, request: 0.0000004, source: "https://azure.microsoft.com/en-us/pricing/details/bandwidth/" },
  },
  {
    id: "google",
    name: "Google Cloud",
    region: "us-east1",
    // Per second in the list: 0.000018 and 0.000002. Free each month: 240,000 and 450,000 seconds.
    machine: { service: "Cloud Run", cpu: 0.0648, memory: 0.0072, freeCpu: 240_000 / 3600, freeMemory: 450_000 / 3600, source: "https://cloud.google.com/run/pricing" },
    files: { service: "Cloud Storage", gb: 0.12, free: 100, request: 0.0000004, source: "https://cloud.google.com/storage/pricing" },
  },
];

/** The machine that each person gets, and what one person downloads: the whole build server of the demo. */
export const PROCESSORS = 1, MEMORY = 2, DOWNLOAD = 0.033, REQUESTS = 60;

const above = (amount, free = 0) => Math.max(0, amount - free);

/** Dollars for an hour of one machine */
export const hourly = ({ machine: m }) => PROCESSORS * m.cpu + MEMORY * m.memory;
/** Dollars a month, for people who each use their machine for some hours. */
export const rent = ({ machine: m }, people, hours) =>
  above(people * hours * PROCESSORS, m.freeCpu) * m.cpu + above(people * hours * MEMORY, m.freeMemory) * m.memory;
export const send = ({ files: f }, people) =>
  above(people * DOWNLOAD, f.free) * f.gb + people * REQUESTS * f.request;

/** Whole dollars, and cents only for small sums. */
export const dollars = (n) => {
  const digits = n < 10 ? 2 : 0;
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: digits });
};
