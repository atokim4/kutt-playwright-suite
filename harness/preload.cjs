// Loaded into the app's process with `node --require`. The app's code stays untouched; three outside things are
// put under the tests' control so that a run never depends on the network or on waiting:
//   1. the clock can be moved forward, and periodic jobs that would have run by then are run,
//   2. DNS answers for *.test come from here,
//   3. the app stops when the test process that started it goes away.
// It also reports when this very process is listening: asking the port would let another process answer.
const dns = require("node:dns");
const net = require("node:net");
const { promisify } = require("node:util");

const RealDate = Date;
let offset = 0;
const now = () => RealDate.now() + offset;
globalThis.Date = class Date extends RealDate {
  constructor(...args) {
    if (args.length === 0) super(now());
    else super(...args);
  }
  static now() { return now(); }
};

const jobs = new Set();
const realSetInterval = globalThis.setInterval;
globalThis.setInterval = (fn, period, ...args) => {
  const job = { period: Number(period) || 1, last: now(), run: () => { job.last = now(); return fn(...args); } };
  jobs.add(job);
  const timer = realSetInterval(job.run, period);
  const close = timer.close;
  timer.close = function () { jobs.delete(job); return close.call(this); };
  timer.job = job;
  return timer;
};
const realClearInterval = globalThis.clearInterval;
globalThis.clearInterval = timer => { if (timer?.job) jobs.delete(timer.job); realClearInterval(timer); };

process.on("message", message => {
  if (typeof message?.advance !== "number") return;
  offset += message.advance;
  for (const job of [...jobs]) if (now() - job.last >= job.period) job.run();
  process.send({ advanced: message.advance });
});
const realListen = net.Server.prototype.listen;
net.Server.prototype.listen = function (...args) {
  this.once("listening", () => process.send({ listening: true }));
  return realListen.apply(this, args);
};
process.on("disconnect", () => process.exit(0));

const realLookup = dns.lookup;
const answer = host => {
  let hash = 0;
  for (const char of host) hash = (hash * 31 + char.charCodeAt(0)) % 254;
  return { address: `203.0.113.${hash + 1}`, family: 4 };
};
const isOurs = host => typeof host === "string" && host.endsWith(".test");
dns.lookup = (host, options, callback) => {
  const done = callback ?? options;
  if (!isOurs(host)) return realLookup(host, options, callback);
  const { address, family } = answer(host);
  process.nextTick(() => (typeof options === "object" && options?.all) ? done(null, [{ address, family }]) : done(null, address, family));
};
dns.lookup[promisify.custom] = async (host, options) => isOurs(host) ? answer(host) : promisify(realLookup)(host, options);
