/** Conventions agents follow when they create dev code (served by the dev_guide tool). */
export const DEV_GUIDE = `# Dev code guide — Modules for Virtual Tabletops

Dev code is private: test harnesses, build and audit scripts, reference notes. It is never shown on the
public site. Agents read it with access level "All projects + dev code" (code: "dev").

## Where things go
- **Project dev code** (project → Code → Private dev code): what only this project needs — its harness
  suites, fixtures, audits, briefs.
- **Shared package** (Admin → Shared packages): code reused by several projects, e.g. a common harness
  framework. It lives at /home/claude/shared/<name> (its *original location*); links that point under
  it resolve to the package. Declare that path in the package's own dev.json, so the site picks it up
  on upload:  { "origin": "/home/claude/shared/harness-core", ... }
- **Never upload licensed third-party sources** (e.g. the Foundry VTT client). Declare them as external
  requirements instead (below).

## Standard locations (use these in every project, so one machine serves them all)
| What | Path where dev code is built | Variable |
| --- | --- | --- |
| Foundry VTT (licensed, never uploaded) | /home/claude/fvtt-src/x/foundryvtt | FOUNDRY_ROOT |
| Shared packages | /home/claude/shared/<package-slug> | (links; resolved by the site) |
| Third-party systems and modules, not stored (dnd5e, midi-qol, DAE, AC5e, …) | /home/claude/ext/<name>-<version>, e.g. /home/claude/ext/dnd5e-6.1.0 | <NAME>_ROOT, e.g. DND5E_ROOT, MIDI_QOL_ROOT, DAE_ROOT, AC5E_ROOT |
| This project's dev code | /home/claude/<project-slug> | (resolve from the script's location) |
- Use the same variable name for the same thing everywhere, and say in dev.json "external" which
  version and where to get it (a git tag, or a file in the chat's project files).
- Commands in dev.json ("setup", "test", "release") never set variables inline
  (not "FOUNDRY_ROOT=/home/claude/… sh setup.sh"): the person or the setup script sets them.
- Before choosing a version of a third-party system, check what other projects' dev.json use
  (search_code with code "dev" and file_pattern "dev.json") and match it unless this module needs another.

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
6. **Include the handover: HANDOVER.md at the root**, the one file a new session reads first. It starts
   with how to restore (get_dev_download for this project, FOUNDRY_ROOT), then the current state,
   decisions and rules that still apply, verified API facts, and what's next. Keep it in the dev code,
   not only in a chat or project notes, and update it with every upload. Older briefs and reports can
   stay alongside it as history.

## Creating a dev environment for a module that has none
Goal: any new chat or machine restores it with get_dev_download, runs the tests against Foundry, and
rebuilds the release that is live on the site.
1. **Look first.** list_shared_packages (reuse them: link, never copy), get_project for this module
   (live release and public code), and the dev code of a module that already has one (list_projects
   shows devCode; easy-encounters is a complete example) as the model to follow.
2. **Layout** (recommended for new ones; existing layouts can stay):
     <project-slug>/
       dev.json, README.md, HANDOVER.md
       module/    the module's working source with its git history (.git): what you edit
       harness/   this module's test suites; links into shared packages for the generic harness
       tools/     release build, audits
3. **Minimum contents.**
   - setup: installs what's needed (pip, npm, browsers) and fails clearly if FOUNDRY_ROOT is missing.
   - test: unit tests plus at least one smoke suite that loads the module in the harness against
     Foundry and checks it starts without errors.
   - release: a script that builds the release zip from module/; its file list and module.json must
     match the live release (compare with list_zip_contents).
4. **Generic harness code** (Foundry boot, browser driving, test runner) belongs in a shared package.
   If none exists yet, make one at /home/claude/shared/<name> with "origin" set to that path in its
   dev.json, link to it, and tell the user to upload it before the module's dev code.
5. **If the source you have differs from the live public code**, say so and ask which is right
   before packaging; never pick one silently.
6. **Verify before handing over:** unzip into a different folder, point FOUNDRY_ROOT at a different
   path to the same install, run setup and test from there, and rebuild the release.
7. **Package and hand over:** \`zip -ry\`, the version in the README and the upload description, and
   tell the user where each zip goes (shared packages first).

## Using someone's dev code
Call get_dev_download: it returns short-lived .zip links (project + the shared packages its links use)
and a bash script that unpacks them and re-points links. Set the variables from dev.json first, e.g.
  FOUNDRY_ROOT=/path/to/foundryvtt bash setup.sh ./work
`;
