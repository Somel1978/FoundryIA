// Prints the version of the PM2 daemon that is already running (nothing if none is).
// The daemon keeps the version of whichever pm2 started it, e.g. an older global install.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const home = process.env.PM2_HOME || path.join(os.homedir(), ".pm2");
let pid;
try {
  pid = Number(fs.readFileSync(path.join(home, "pm2.pid"), "utf8"));
  process.kill(pid, 0);
} catch {
  process.exit(0); // no daemon running: nothing to compare
}

const pm2 = require("pm2");
const done = () => process.exit(0);
setTimeout(done, 10_000).unref();
pm2.connect((err) => {
  if (err) return done();
  pm2.getVersion((e, version) => {
    if (!e && version) process.stdout.write(String(version));
    pm2.disconnect();
    done();
  });
});
