#!/usr/bin/env node
// PatternFlow command line. Every command works on the project that owns the nearest
// .patternflow-ai-factory folder (or --project <dir>). The driver, the validators and the gate tool
// run as child processes of the engine; this file only dispatches.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { ENGINE_DIR, PACKAGE_DIR, findProjectRoot, loadProject } from '../engine/lib/project.mjs';
import * as ops from './ops.mjs';

const argv = process.argv.slice(2);
const cmd = argv[0];
const rest = argv.slice(1);
const flag = (n) => rest.includes(n);
const opt = (n) => {
  const i = rest.indexOf(n);
  return i >= 0 ? rest[i + 1] : undefined;
};

const HELP = `PatternFlow ${ops.VERSION} - the pattern-driven AI Software Factory

Usage: patternflow <command> [options]      (every command accepts --project <dir>)

Project
  init [--name <n>] [--base <branch>] [--primary-name <id>] [--srpe-name <name>]
       [--secondary-name <id> --secondary-root <dir>] [--vendor] [--force]
       [--decisions on|off]
                          scaffold .patternflow-ai-factory, the pipeline skills and the agents;
                          --vendor also copies the engine into .patternflow-ai-factory/kit;
                          in a terminal it then explains the decision module and asks
                          whether to turn it on (--decisions answers in advance)
  migrate [--dry-run] [--vendor] [--rewrite-refs]
                          from the old kit (.ai-factory): a fresh scaffold, then the project's
                          own files (documents, task records, registry, factory config, e2e
                          probes, its own agents, loop records) and settings are carried into
                          it; --rewrite-refs also rewrites the old paths and commands in the
                          repository's other files (CLAUDE.md, package.json, skills)
  repair [--dry-run] [--all]
                          fix a broken install, or bring a project to the installed version
                          after an upgrade: missing kit files are written again, the kit's
                          own files (protocols, task template, a vendored engine) replaced;
                          edited agents and pipeline skills are only listed (--all replaces
                          them too); the project's own documents and config are not touched
  benchmark [--since <YYYY-MM-DD>] [--json] [--out <file>] [--local]
                          numbers to publish about this project's runs: tasks per lane, cost,
                          time, tokens, gates, verify, longest unattended run; from every
                          run's ledger (working tree and records branch), task names left out
  verify-records          check the run seals: each run's journal and event ledger unchanged
                          since the run ended, and the chain of seals unbroken
  decisions [on | off]    the optional decision module (Jev, by TypeSafe): what it does and
                          whether it is on; on or off changes it
  doctor                  preflight checks of the project and the environment
  status [--json]         project, driver, pending gates and the last run
  sync-agents [--check] [--prune]
                          write .claude/agents from .patternflow-ai-factory/agents with absolute
                          paths for this machine (never the reverse; not tracked by git)
  new-agent <name>        create .patternflow-ai-factory/agents/<name>.md from the template
  validate-registry       check the pattern registry against its contract
  srpe [name <name>]       the Sr. PE (Senior Principal Engineer), the planning session that
                          decides and never builds: show its name, or give it a new one
  translate [--check] [--journal <run>]
                          with i18n.language set: translate (and condense) the TODO
                          entries and owner docs not in English, keeping the originals;
                          --check lists them; --journal copies a run journal back into
                          your language (docs/languages.md)
  packs [list | validate | show <pack>/<block>]
                          the block packs a project starts from
  history <T-ID> | --module <name>
                          the DONE entries of a task or a module, from DONE.md and its archive
  signing [status | provider-key]
                          commit signing: who signs what, which keys are found; provider-key
                          creates the provider's key once and prints it for PROVIDER_SIGNING_KEY
  commit --kind task|spec|kit [-- <git commit arguments>]
                          a commit outside the loop, with the kind's author, key and message
                          lines; spec also gets a tag co-signed by the provider
  ci [--base <ref>] [--labels <a,b>] [--promotion] [--dry-run] [--json <file>]
                          in the project's CI: the pull request's tier (its ci: labels, set from
                          the Sr. PE's plan), raised by what the diff touches; runs its commands

Loop
  run [driver options]    run the unattended loop (patternflow run --help)
  control <pause|resume|kill|skip|retry|approve|start_task> [task|milestone]
                          send a command to the running driver
  gate-answer <T-ID> confirmed | <lane> --reasoning "<text>"
                          answer a pending lane gate
  lint-new <repoRoot> [baseRef]
                          lint gate: only the lines the task branch changed

Interface
  serve [--port <n>] [--host <addr>] [--token <t>] [--no-output]
                          web dashboard and HTTP API over every registered project
  serve --snapshot <file> [--runs <n>] [--sessions <n>] [--no-output]
                          the same dashboard as one self-contained page of this project,
                          to publish where no browser reaches the server (a cloud
                          session); it only shows. The newest runs (10) and sessions (20)
                          are carried in full
  projects [list | add <dir> | remove <id>]
                          projects the dashboard serves (~/.patternflow/projects.json)
`;

const fail = (msg) => {
  console.error(`patternflow: ${msg}`);
  process.exit(2);
};
const engine = (script, args) => {
  const r = spawnSync(process.execPath, [join(ENGINE_DIR, script), ...args], { stdio: 'inherit' });
  process.exit(r.status ?? 1);
};
const project = () => {
  try {
    return loadProject();
  } catch (e) {
    return fail(String(e.message || e));
  }
};
const mark = (ok) => (ok === null ? '-' : ok ? 'ok' : 'FAIL');
// --decisions on|off: the owner's answer about the decision module, given in advance.
const decisionsFlag = () => {
  const v = opt('--decisions');
  if (v === undefined) return null;
  if (v !== 'on' && v !== 'off') fail('--decisions takes on or off');
  return v === 'on';
};
// After a first init: say what the decision module is and let the owner choose. It stays off
// unless they say yes; without a terminal the note is printed with the command that turns it on.
const askDecisions = async (root) => {
  if (opt('--decisions') !== undefined) return;
  console.log(`\n${ops.DECISION_MODULE_NOTE}\n`);
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    console.log('It is off. Turn it on when you decide: patternflow decisions on');
    return;
  }
  const { createInterface } = await import('node:readline/promises');
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await rl.question('Turn the decision module on? [y/N] ')).trim().toLowerCase();
  rl.close();
  const on = answer === 'y' || answer === 'yes';
  if (on) ops.setDecisionModule(loadProject({ root }), true);
  console.log(on ? 'decision module: on. It needs TYPESAFE_API_KEY and @typesafe-ai/sdk; `patternflow doctor` checks both.' : 'decision module: off. Change it any time: patternflow decisions on');
};

switch (cmd) {
  case undefined:
  case 'help':
  case '--help':
  case '-h':
    console.log(HELP);
    break;

  case '--version':
  case 'version':
    console.log(ops.VERSION);
    break;

  case 'init': {
    const root = resolve(opt('--project') || process.cwd());
    try {
      const r = ops.initProject({
        root,
        name: opt('--name'),
        baseBranch: opt('--base'),
        primaryName: opt('--primary-name') || 'app',
        secondaryName: opt('--secondary-name') || null,
        secondaryRoot: opt('--secondary-root') || null,
        vendor: flag('--vendor'),
        force: flag('--force'),
        srpeName: opt('--srpe-name') || null,
        decisionModule: decisionsFlag(),
      });
      console.log(`${r.fresh ? 'initialised' : 'updated'} ${root.replace(/\\/g, '/')}/.patternflow-ai-factory (${r.written.length} file(s) written)`);
      if (r.sync.copied.length) console.log(`agents synced to .claude/agents: ${r.sync.copied.join(', ')}`);
      if (r.sync.strays.length)
        console.log(`agents in .claude/agents that are not from the kit: ${r.sync.strays.join(', ')} (patternflow sync-agents --prune removes them)`);
      console.log(
        'next: fill .patternflow-ai-factory/docs/00-product/PRODUCT-VISION.md, the standards in docs/50-standards, the verify commands in factory.config.json and the backlog in docs/20-tasks/TODO.md; then run `patternflow doctor`.'
      );
      if (r.fresh) await askDecisions(root);
    } catch (e) {
      fail(String(e.message || e));
    }
    break;
  }

  case 'migrate': {
    const root = resolve(opt('--project') || process.cwd());
    const dry = flag('--dry-run');
    try {
      const r = ops.migrateProject({ root, dryRun: dry, rewriteRefs: flag('--rewrite-refs'), init: { vendor: flag('--vendor'), decisionModule: decisionsFlag() } });
      console.log(`${dry ? 'would migrate' : 'migrated'} ${root.replace(/\\/g, '/')}/.ai-factory into .patternflow-ai-factory${r.name ? ` (project ${r.name})` : ''}`);
      console.log(`${dry ? 'to carry' : 'carried'}: ${r.carried.length} file(s): documents, task records, pattern registry, factory config, e2e probes, history, loop records${r.agents.length ? `, the project's own agents (${r.agents.join(', ')})` : ''}; old commands and paths rewritten`);
      if (r.kept.length) console.log(`from PatternFlow, not from the old folder: ${r.kept.join(', ')}`);
      if (r.left.length) console.log(`not carried (PatternFlow brings its own): ${r.left.join(', ')}`);
      for (const n of r.notes) console.log(n);
      if (r.decisionsCarried !== null && decisionsFlag() === null) console.log(`decision module: ${r.decisionsCarried ? 'on' : 'off'}, as in the old kit (patternflow decisions on|off changes it)`);
      if (r.rewritten.length) console.log(`rewritten outside the kit: ${r.rewritten.join(', ')}`);
      else if (r.outside.length && dry && flag('--rewrite-refs'))
        console.log(`would rewrite outside the kit (--rewrite-refs): ${r.outside.join(', ')}`);
      else if (r.outside.length)
        console.log(`still name .ai-factory outside the kit: ${r.outside.join(', ')}. ${dry ? 'Add --rewrite-refs to rewrite them too' : 'Rewrite them by hand, or migrate again from a clean checkout with --rewrite-refs'}`);
      if (!dry) {
        console.log(
          'next: run `patternflow doctor` and follow what it reports, review the result, then delete the old folder: git rm -r .ai-factory'
        );
        if (r.decisionsCarried === null) await askDecisions(root);
      }
    } catch (e) {
      fail(String(e.message || e));
    }
    break;
  }

  case 'repair': {
    const root = findProjectRoot() || resolve(opt('--project') || process.cwd());
    const dry = flag('--dry-run');
    try {
      const r = ops.repairProject({ root, dryRun: dry, all: flag('--all') });
      const say = (label, list) => list.length && console.log(`${label} (${list.length}): ${list.join(', ')}`);
      say(dry ? 'missing, to write again' : 'written again', r.restored);
      say(dry ? "the kit's own files, to replace" : "the kit's own files, replaced", r.updated);
      say('differ from the kit and kept (yours to edit; `patternflow repair --all` replaces them)', r.differ);
      if (r.vendored) console.log(`vendored engine in .patternflow-ai-factory/kit: ${dry ? 'would be copied again' : 'copied again'} from PatternFlow ${ops.VERSION}`);
      if (r.sync?.copied.length) console.log(`agents synced to .claude/agents: ${r.sync.copied.join(', ')}`);
      if (!r.restored.length && !r.updated.length && !r.differ.length) console.log(`nothing to repair: the kit files match PatternFlow ${ops.VERSION}`);
      if (!dry) console.log('next: patternflow doctor');
    } catch (e) {
      fail(String(e.message || e));
    }
    break;
  }

  case 'benchmark': {
    const p = project();
    const { allRunEvents } = await import('../server/history.mjs');
    const { benchmark, benchmarkMarkdown } = await import('../engine/lib/benchmark.mjs');
    const since = opt('--since');
    if (since && !/^\d{4}-\d{2}-\d{2}$/.test(since)) fail('--since takes a date: YYYY-MM-DD');
    // The owner's lane-gate answers: Jev's and the Sr. PE's agreement with them, by band.
    const laneRouter = await import('../engine/decisions/lane-router.mjs');
    let cases = [];
    try {
      cases = laneRouter.labelledCases({ calibrationDir: p.cfg.decisions?.laneRouter?.calibrationDir || join(p.dataDir, 'decisions', 'calibration') });
    } catch {
      /* no calibration store yet */
    }
    const b = benchmark(allRunEvents(p, { refs: !flag('--local') }), { since, cases });
    const text = flag('--json') ? JSON.stringify(b, null, 2) + '\n' : benchmarkMarkdown(b, { project: p.name });
    const outFile = opt('--out');
    if (outFile) {
      writeFileSync(resolve(outFile), text);
      console.log(`benchmark of ${b.runs} run(s) written to ${outFile}`);
    } else process.stdout.write(text);
    break;
  }

  case 'verify-records': {
    const p = project();
    const { verifySeals } = await import('../engine/lib/seal.mjs');
    const r = verifySeals({ root: p.root, journalDir: join(p.dataDir, 'journal') });
    if (!r.seals) console.log('no sealed run yet (a run seals its journal and ledger when it ends)');
    else console.log(`${r.seals} sealed run(s), ${r.files} file(s)${r.problems.length ? '' : ': unchanged since they were sealed'}`);
    for (const line of r.problems) console.log(`FAIL ${line}`);
    process.exit(r.problems.length ? 1 : 0);
    break;
  }

  case 'decisions': {
    const p = project();
    const [action] = rest.filter((a, i) => !a.startsWith('--') && rest[i - 1] !== '--project');
    try {
      if (action === 'on' || action === 'off') {
        ops.setDecisionModule(p, action === 'on');
        console.log(`decision module: ${action}`);
        if (action === 'on')
          console.log('it needs TYPESAFE_API_KEY (environment or .patternflow-ai-factory/loop/.env) and the optional @typesafe-ai/sdk package; `patternflow doctor` checks both.');
      } else if (action) fail('usage: patternflow decisions [on | off]');
      else {
        console.log(ops.DECISION_MODULE_NOTE);
        console.log(`\nNow: ${ops.decisionModuleOn(p) ? 'on' : 'off'}. Change it with \`patternflow decisions on\` or \`patternflow decisions off\`.`);
      }
    } catch (e) {
      fail(String(e.message || e));
    }
    break;
  }

  case 'doctor': {
    const r = ops.doctor(findProjectRoot());
    for (const c of r.checks) console.log(`${mark(c.ok).padEnd(5)}${c.name}${c.detail ? `: ${c.detail}` : ''}`);
    process.exit(r.ok ? 0 : 1);
    break;
  }

  case 'status': {
    const p = project();
    const data = { ...ops.overview(p), gates: ops.listGates(p).map((g) => g.task), lastRun: ops.listRuns(p)[0] || null };
    if (flag('--json')) console.log(JSON.stringify(data, null, 2));
    else {
      console.log(`${data.project}  base ${data.baseBranch}  repos ${data.repos.map((r) => r.name).join(', ')}`);
      console.log(`driver: ${data.driverPid ? `running (pid ${data.driverPid})` : 'not running'}`);
      console.log(`pending lane gates: ${data.gates.join(', ') || 'none'}`);
      const l = data.lastRun;
      console.log(
        l
          ? `last run ${l.runId}: ${l.status}, ${l.tasksDone} task(s) done, ${l.tasksParked} parked, ${l.toolCalls} tool call(s), $${l.usd ?? 0}`
          : 'no run yet'
      );
    }
    break;
  }

  case 'sync-agents': {
    const p = project();
    const r = ops.syncAgents(p.root, { check: flag('--check'), prune: flag('--prune') });
    for (const [k, label] of [
      ['copied', flag('--check') ? 'out of date' : 'copied'],
      ['invalid', 'invalid'],
      ['strays', 'not from the kit'],
      ['removed', 'removed'],
    ])
      if (r[k].length) console.log(`${label}: ${r[k].join(', ')}`);
    if (!r.copied.length && !r.invalid.length && !r.strays.length && !r.removed.length)
      console.log(`in sync (${r.unchanged.length} agent(s))`);
    process.exit(r.invalid.length || (flag('--check') && r.copied.length) ? 1 : 0);
    break;
  }

  case 'new-agent': {
    const p = project();
    if (!rest[0] || rest[0].startsWith('--')) fail('usage: patternflow new-agent <name>');
    try {
      const file = ops.newAgent(p.root, rest[0]);
      console.log(`created ${file.replace(/\\/g, '/')}; fill it in, then run \`patternflow sync-agents\``);
    } catch (e) {
      fail(String(e.message || e));
    }
    break;
  }

  case 'control': {
    const p = project();
    const [name, target] = rest.filter((a, i) => !a.startsWith('--') && rest[i - 1] !== '--project');
    if (['skip', 'retry', 'start_task', 'approve'].includes(name) && !target)
      fail(`control ${name} needs a ${name === 'approve' ? 'milestone' : 'task id'}`);
    const args = name === 'approve' ? { milestone: target } : target ? { task: target } : {};
    try {
      ops.writeControl(p, name, args);
      console.log(`sent ${name}${target ? ` ${target}` : ''}${ops.runningDriver(p) ? '' : ' (no driver is running; it applies when one starts)'}`);
    } catch (e) {
      fail(String(e.message || e));
    }
    break;
  }

  case 'srpe': {
    const { srpeName } = await import('../engine/lib/srpe.mjs');
    const p = project();
    const [action, ...words] = rest.filter((a, i) => !a.startsWith('--') && rest[i - 1] !== '--project');
    if (action === 'name' && words.length) {
      try {
        const n = ops.setSrpeName(p, words.join(' '));
        console.log(`the Sr. PE of ${p.name} now goes by ${n}`);
      } catch (e) {
        fail(String(e.message || e));
      }
    } else if (!action) {
      const n = srpeName(p.cfg);
      console.log(n ? `the Sr. PE of ${p.name} goes by ${n}` : `the Sr. PE of ${p.name} has no name yet: patternflow srpe name <name>`);
      console.log('Sr. PE: Senior Principal Engineer. The planning session: it reads the backlog, the product vision and the decision policy, plans each task, picks its lane and hands it to task-orchestrator. It decides; it never writes code or runs anything.');
    } else fail('usage: patternflow srpe [name <name>]');
    break;
  }

  case 'signing': {
    const sg = await import('../engine/lib/signing.mjs');
    const p = project();
    const [action = 'status'] = rest.filter((a, i) => !a.startsWith('--') && rest[i - 1] !== '--project');
    if (action === 'provider-key') {
      const sc = sg.signingConfig(p.cfg);
      const made = sg.generateProviderKey(sc.provider);
      if (!made.ok) fail(`could not create the key: ${made.error}`);
      console.log(`Created ${sc.provider.name} <${sc.provider.email}>, fingerprint ${made.fingerprint}.`);
      console.log('\nSet this as the secret PROVIDER_SIGNING_KEY of the environment (base64 of the armored secret key):\n');
      console.log(Buffer.from(made.secret).toString('base64'));
      console.log('\nPublic key (to publish, or add to the account that owns the email):\n');
      console.log(made.public);
      break;
    }
    if (action !== 'status') fail('usage: patternflow signing [status | provider-key]');
    const s = sg.resolveSigning({ cfg: p.cfg, root: p.root, importKeys: false });
    const sc = sg.signingConfig(p.cfg);
    console.log(`signing: ${s.enabled ? 'on' : 'off'} (loop.config.json signing.enabled)`);
    console.log(`owner:    ${s.owner.name || '?'} <${s.owner.email || '?'}>, key ${s.owner.key || 'none'}`);
    console.log(`provider: ${s.provider.name} <${s.provider.email}>, ${s.provider.key ? `signed through ${s.provider.via}${s.provider.key !== sg.ENVIRONMENT_KEY ? ` (key ${s.provider.key})` : ''}` : 'no signing found'}`);
    for (const k of sg.KINDS) {
      const pol = sc.kinds[k];
      const lines = sg.kindLines(sc, k);
      console.log(`${k.padEnd(5)} author ${pol.author}, signed by ${pol.sign}${lines.length ? `, lines: ${lines.join(' | ')}` : ''}`);
    }
    for (const i of s.issues) console.log(`- ${i}`);
    process.exit(s.enabled && s.issues.length ? 1 : 0);
  }

  case 'commit': {
    const sg = await import('../engine/lib/signing.mjs');
    const p = project();
    const kind = opt('--kind');
    if (!sg.KINDS.includes(kind)) fail(`usage: patternflow commit --kind ${sg.KINDS.join('|')} [-- <git commit arguments>]`);
    const s = sg.resolveSigning({ cfg: p.cfg, root: p.root });
    const sc = sg.signingConfig(p.cfg);
    const pol = sc.kinds[kind];
    const who = sg.identityFor(s, kind);
    if (!who.name || !who.email) fail(`no ${pol.author} identity for a ${kind} commit:\n- ${s.issues.join('\n- ')}`);
    if (pol.sign !== 'none' && !who.key) fail(`cannot sign a ${kind} commit (${pol.sign}):\n- ${s.issues.join('\n- ')}`);
    if (pol.sign === 'owner+provider-tag' && !s.provider.key) fail(`no provider key for the co-signature tag:\n- ${s.issues.join('\n- ')}`);
    const dd = rest.indexOf('--');
    const gitArgs = dd >= 0 ? rest.slice(dd + 1) : [];
    const extra = sg.kindLines(sc, kind).flatMap((line) => ['-m', line]);
    const r = spawnSync('git', ['-C', p.root, 'commit', ...gitArgs, ...extra], { stdio: 'inherit', env: { ...process.env, ...sg.gitEnv(who) } });
    if (r.status !== 0) process.exit(r.status || 1);
    if (pol.sign === 'owner+provider-tag') {
      const sha = spawnSync('git', ['-C', p.root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
      const t = sg.cosign(p.root, sha, s.provider);
      if (!t.ok) fail(`committed ${sha.slice(0, 7)}, but the provider's co-signature tag failed: ${t.error}`);
      console.log(`co-signed by ${s.provider.name}: tag ${t.tag} (push it with the branch: git push origin ${t.tag})`);
    }
    break;
  }

  case 'ci': {
    const { ciConfig, ciConfigIssues, fromLabels, decideCi, ciCommands, ciReport } = await import('../engine/lib/ci-tiers.mjs');
    const p = project();
    const issues = ciConfigIssues(p.factory);
    if (issues.length) fail(`factory.config: ${issues.join('; ')}`);
    const cfg = ciConfig(p.factory);
    if (!Object.keys(cfg.workspaces).length) fail('factory.config.json has no ci.workspaces: nothing to run (docs/ci.md)');
    const base = opt('--base') || `origin/${p.baseBranch || 'main'}`;
    const diff = spawnSync('git', ['-C', p.root, 'diff', '--name-only', `${base}...HEAD`], { encoding: 'utf8' });
    if (diff.status !== 0) fail(`git diff ${base}...HEAD failed: ${diff.stderr.trim()} (fetch the base first)`);
    const files = diff.stdout.split('\n').filter(Boolean);
    const planned = fromLabels(opt('--labels') ?? process.env.PATTERNFLOW_CI_LABELS ?? '', cfg);
    const decision = decideCi({ planned, files, cfg, promotion: flag('--promotion') });
    const commands = ciCommands(decision, cfg);
    const results = [];
    let failed = false;
    if (!flag('--dry-run'))
      for (const c of commands) {
        const t0 = Date.now();
        console.log(`\n== ${c.workspace} ${c.step}: ${c.command}`);
        const r = spawnSync(c.command, { cwd: p.root, shell: true, stdio: 'inherit' });
        results.push({ ...c, ok: r.status === 0, seconds: Math.round((Date.now() - t0) / 1000) });
        if (r.status !== 0) {
          failed = true;
          break;
        }
      }
    const report = ciReport(decision, results);
    console.log(`\n${report}`);
    if (flag('--dry-run')) for (const c of commands) console.log(`${c.workspace} ${c.step}: ${c.command}`);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
    if (opt('--json')) writeFileSync(opt('--json'), JSON.stringify({ base, ...decision, commands, results, failed }, null, 2));
    process.exit(failed ? 1 : 0);
  }

  case 'history': {
    const { findEntries } = await import('../engine/lib/done-archive.mjs');
    const p = project();
    const module = opt('--module');
    const [id] = rest.filter((a, i) => !a.startsWith('--') && !['--project', '--module'].includes(rest[i - 1]));
    if (!id && !module) fail('usage: patternflow history <T-ID> | --module <name>');
    const found = findEntries(join(p.kitDir, 'docs', '20-tasks'), id ? { id } : { module });
    if (!found.length) fail(`no DONE entry for ${id || `module ${module}`} in DONE.md or its archive`);
    for (const e of found) console.log(`${relative(p.root, e.file).replace(/\\/g, '/')}\n${e.text}\n`);
    break;
  }

  case 'translate': {
    const i18n = await import('../engine/lib/i18n.mjs');
    const { modelCall } = await import('../engine/lib/model-call.mjs');
    const p = project();
    const cfg = i18n.i18nConfig(p.factory);
    if (!cfg) fail('i18n is off: set i18n.language in .patternflow-ai-factory/factory.config.json (docs/languages.md)');
    let spent = 0;
    const run = async (prompt) => {
      const r = await modelCall(p.cfg, prompt);
      spent += r.cost || 0;
      if (!r.ok) throw new Error(`model call failed: ${r.error}`);
      return r.text;
    };
    try {
      if (opt('--journal')) {
        const out = await i18n.journalInOwnerLanguage(p.root, cfg, opt('--journal'), run);
        console.log(`written ${out}${spent ? ` ($${spent.toFixed(3)})` : ''}`);
        break;
      }
      const left = i18n.untranslated(p.root, cfg);
      if (flag('--check')) {
        for (const u of left) console.log(`${u.kind.padEnd(4)} ${u.key}`);
        console.log(left.length ? `${left.length} not in English` : 'everything the agents read is in English');
        process.exit(left.length ? 1 : 0);
      }
      if (!left.length) {
        console.log('everything the agents read is in English');
        break;
      }
      const report = await i18n.translateProject(p.root, cfg, run);
      for (const r of report)
        console.log(
          r.ok
            ? `ok   ${r.key}: ${r.before} -> ${r.after} characters${r.condensed ? ' (condensed)' : ''}; original in ${r.original}`
            : `FAIL ${r.key}: left as written (${r.missing.join('; ')})`
        );
      console.log(`review with \`git diff\`, then commit${spent ? `; spent $${spent.toFixed(3)}` : ''}`);
      process.exit(report.every((r) => r.ok) ? 0 : 1);
    } catch (e) {
      fail(String(e.message || e));
    }
    break;
  }

  case 'packs': {
    const { loadPacks, findBlock, GROUPS } = await import('../engine/lib/packs.mjs');
    const root = findProjectRoot();
    const packs = loadPacks(root);
    const [action = 'list', ref] = rest.filter((a, i) => !a.startsWith('--') && rest[i - 1] !== '--project');
    if (action === 'validate') {
      let bad = 0;
      for (const p of packs) {
        console.log(`${p.issues.length ? 'FAIL' : 'ok  '} ${p.id} (${p.source}) ${p.file.replace(/\\/g, '/')}`);
        for (const i of p.issues) console.log(`       ${i}`);
        bad += p.issues.length ? 1 : 0;
      }
      process.exit(bad ? 1 : 0);
    } else if (action === 'show') {
      const found = findBlock(packs, ref);
      if (!found) fail(`no block "${ref}"; use <pack>/<block>, for example core/data-table`);
      const layers = Object.fromEntries(Object.entries(found.block.layers || {}).map(([id, cfg]) => [id, { ...found.pack.layers[id], ...cfg }]));
      console.log(JSON.stringify({ ...found.block, ...(Object.keys(layers).length ? { layers } : {}) }, null, 2));
    } else if (action === 'list') {
      for (const p of packs) {
        if (!p.pack) {
          console.log(`${p.id} (${p.source}): ${p.issues[0]}`);
          continue;
        }
        console.log(`${p.id} ${p.pack.version} (${p.source})${p.issues.length ? `  ${p.issues.length} problem(s): run \`patternflow packs validate\`` : ''}`);
        for (const g of GROUPS) {
          const blocks = p.pack.blocks.filter((b) => b.group === g);
          if (blocks.length) console.log(`  ${g.padEnd(8)}${blocks.map((b) => b.id + (b.level === 'composite' ? '*' : '')).join(', ')}`);
        }
      }
      console.log('* composite: made of other blocks');
    } else fail('usage: patternflow packs [list | validate | show <pack>/<block>]');
    break;
  }

  case 'run':
    engine('run.mjs', rest);
    break;
  case 'validate-registry':
    engine('validate-registry.mjs', rest);
    break;
  case 'gate-answer':
    engine('gate-answer.mjs', rest);
    break;
  case 'lint-new':
    engine(join('lib', 'lint-new.mjs'), rest);
    break;

  case 'projects': {
    const reg = await import('../server/registry.mjs');
    const [action = 'list', target] = rest.filter((a, i) => !a.startsWith('--') && rest[i - 1] !== '--project');
    try {
      if (action === 'add') {
        const p = reg.addProject(target || process.cwd());
        console.log(`${p.id}  ${p.root}`);
      } else if (action === 'remove') {
        if (!target) fail('usage: patternflow projects remove <id>');
        console.log(reg.removeProject(target) ? `removed ${target}` : `no project with id ${target}`);
      } else if (action === 'list') {
        const rows = reg.listProjects();
        for (const p of rows) console.log(`${p.id}  ${p.root}`);
        if (!rows.length) console.log('no project registered; run `patternflow projects add <dir>` or start `patternflow serve` inside one');
      } else fail('usage: patternflow projects [list | add <dir> | remove <id>]');
    } catch (e) {
      fail(String(e.message || e));
    }
    break;
  }

  case 'serve': {
    const server = join(PACKAGE_DIR, 'server', 'server.mjs');
    if (!existsSync(server)) fail('the web server is not part of this install');
    if (flag('--snapshot')) {
      const out = opt('--snapshot');
      if (!out || out.startsWith('--')) fail('--snapshot takes the file to write');
      const count = (name, d) => {
        const v = opt(name);
        if (v === undefined) return d;
        if (!/^\d+$/.test(v)) fail(`${name} takes a number`);
        return Number(v);
      };
      const { buildSnapshot } = await import('../server/snapshot.mjs');
      const snap = buildSnapshot({ project: project(), runs: count('--runs', 10), sessions: count('--sessions', 20), output: !flag('--no-output') });
      mkdirSync(dirname(resolve(out)), { recursive: true });
      writeFileSync(resolve(out), snap.html);
      console.log(
        `snapshot of ${snap.project}: ${relative(process.cwd(), resolve(out)) || out} (${(snap.bytes / 1024 / 1024).toFixed(1)} MB), ` +
          `${snap.runs.full} of ${snap.runs.total} run(s) and ${snap.sessions.full} of ${snap.sessions.total} session(s) in full`
      );
      break;
    }
    const r = spawnSync(process.execPath, [server, ...rest], { stdio: 'inherit' });
    process.exit(r.status ?? 1);
    break;
  }

  default:
    console.error(`patternflow: unknown command "${cmd}"\n`);
    console.log(HELP);
    process.exit(2);
}
