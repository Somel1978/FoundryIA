/** Conventions agents follow when they create dev code (served by the dev_guide tool). */
export const DEV_GUIDE = `# Dev code guide — Modules for Virtual Tabletops

Dev code is private: test harnesses, build and audit scripts, reference notes. It is never shown on the
public site. Agents read it with access level "All projects + dev code" (code: "dev").

## Where things go
- **Project dev code** (project → Code → Private dev code): what only this project needs — its harness
  suites, fixtures, audits, briefs.
- **Shared package** (Admin → Shared packages): code reused by several projects, e.g. a common harness
  framework. Give it an *original location* (the absolute path it lives at on the build machine, e.g.
  /home/claude/shared/harness-core); links that point under it resolve to the package.
- **Never upload licensed third-party sources** (e.g. the Foundry VTT client). Declare them as external
  requirements instead (below).

## Make it portable
1. **No hard-coded machine paths** in scripts. Resolve paths from the script's own location, and read
   external installs from environment variables:
     sh:      H="$(cd "$(dirname "$0")" && pwd)"; : "\${FOUNDRY_ROOT:?set FOUNDRY_ROOT}"
     python:  ROOT = Path(__file__).resolve().parent; FOUNDRY = os.environ["FOUNDRY_ROOT"]
2. **Declare requirements in dev.json** at the root of the dev code:
     {
       "requires": { "foundry": "14.370", "python": ">=3.11", "node": ">=22" },
       "external": {
         "FOUNDRY_ROOT": { "default": "/home/claude/fvtt-src/x/foundryvtt", "description": "Foundry VTT install (not stored)" }
       },
       "shared": ["harness-core"],
       "setup": "sh ee-harness/up.sh",
       "test": "sh ee-harness/run_all.sh"
     }
   "default" is where the external thing lived when the code was built; get_dev_download's setup
   script re-points links under it to $FOUNDRY_ROOT on the new machine.
3. **Symbolic links are fine** — relative for links inside the code, absolute under an external root
   or a shared package's original location. Zip with links kept: \`zip -ry dev.zip <folder>\`
   (plain \`zip -r\` copies the linked files instead; folder uploads in the browser do the same).
4. **Leave out** __pycache__/, *.pyc, *.bak, node_modules/, screenshots and other generated output, and
   anything secret (tokens, .env).
5. **Include a README** saying what the dev code is for, the release it matches (e.g. "for 0.0.0.6"),
   and how to run setup and tests. Put the same version in the upload's description.

## Using someone's dev code
Call get_dev_download: it returns short-lived .zip links (project + the shared packages its links use)
and a bash script that unpacks them and re-points links. Set the variables from dev.json first, e.g.
  FOUNDRY_ROOT=/path/to/foundryvtt bash setup.sh ./work
`;
