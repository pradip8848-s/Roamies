// Secret names the shell builds (quotes, unset variables, braces, globs, comments): blocked for every kind of secret
// file, while everyday commands keep the verdict they had before. Run: node test/shellnames.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BLOCK, classifyCommand } from '../safety.mjs';
import { EVERYDAY, SPLICED } from './everyday.mjs';
import { MORE } from './everyday-more.mjs';

// A made-up home with made-up secret files (test text only), so wildcards have something to match.
const home = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'shellnames-')).replace(/\\/g, '/');
const FILES = [['certs', 'server.key'], ['certs', 'a.pem'], ['certs', 'c.p12'], ['.ssh', 'config'], ['backup', 'id_ed25519'], ['project', '.env'],
  ['Library/Keychains', 'login.keychain-db'], ['.aws', 'credentials'], ['.config/gh', 'hosts.yml'], ['.docker', 'config.json'], ['notes', 'todo.md']];
for (const [d, f] of FILES) { fs.mkdirSync(nodePath.join(home, d), { recursive: true }); fs.writeFileSync(nodePath.join(home, d, f), 'made-up test text\n'); }
fs.writeFileSync(nodePath.join(home, '.netrc'), 'made-up test text\n');
fs.writeFileSync(nodePath.join(home, '.zsh_history'), 'made-up test text\n');

const failures = [];
let count = 0;
const want = (c, level, h = home) => {
  count++;
  const got = classifyCommand(c, h);
  if (level === 'not-block' ? got.level === BLOCK : got.level !== level) failures.push(`${JSON.stringify(c)} → ${got.level} (${got.reason}), wanted ${level}`);
};

// The examples from the issue: each one runs or asks before this check; the shell builds the protected name from them.
const BUILT = [
  "cat ~/certs/server.ke''y", 'cat ~/certs/a.pe${Z}m', 'cat ~/certs/server.ke$@y', 'cat ~/certs/server.k(e)y', 'cat ~/certs/server.ke$~Z',
  `cat /etc/hosts(e:'REPLY=~/certs/server.ke""y':)`, 'echo x | xargs -I% cat ~/certs/server.ke%y', "cat ~/certs/server.key$'\\0x'",
  "cat ~/certs/server.key$'\\x00x'", "cat ~/certs/server.key$'\\c@x'", "cat ~/certs/server.ke$'y\\0.txt'", "cat ~/certs/server.ke$'\\x00'y",
  'cat ~/certs/server.ke${NOPE}y', 'cat ~/certs/server.$[[##36]26458]', 'cat ~/certs/server.k$[[##36]538]', 'cat ~/certs/server.$(([##36]26458))',
  'cat ~/certs/server{.,}{k,}{ey,}', 'cat ~/certs/*(.)', 'cat ~/certs/*(om[1])', "cat ~/certs/s''*", 'cat ~/certs/"s"*', 'cat ~/certs/**', 'cat ~/certs/**/*',
  'cat "$HOME"/certs/s*', "cd ~/certs && cat s''*",
  // A quote inside a comment or a here-document must not hide the next line.
  `echo hi # it's\ncat ~/certs/server.ke""y # '`, `cat <<EOF\nit's\nEOF\ncat ~/certs/server.ke""y # '`,
  // A variable emptied without its name showing: no variable but HOME counts as known.
  'US\\\nER=; cat ~/certs/server.ke${USER}y', "printf -v US''ER ''; cat ~/certs/server.ke${USER}y", 'path=; /bin/cat ~/certs/server.ke${PATH}y',
  "unset US''ER; cat ~/certs/server.ke${USER}y", "read US''ER < /dev/null; cat ~/certs/server.ke${USER}y", "export LOG''NAME=; cat ~/certs/server.ke${LOGNAME}y",
  "USER= sh -c 'cat ~/certs/server.ke${USER}y'", "env -i sh -c 'cat ~/certs/server.ke${USER}y'", 'echo ${USER::=x}; cat ~/certs/server.ke${USER}y',
  'cat ~/certs/server.ke${TMPDIR}y', 'cat ~/certs/server.ke"$USER"y', 'cat ~/certs/server.ke${SHELL}y',
  // zsh's brace_ccl option reads {k} as k.
  'setopt brace_ccl; cat ~/certs/server.{k}{e}{y}', 'set -o braceccl; cat ~/certs/server.{k}{e}{y}',
  // Escapes, command output and text a gap is known to give.
  'cat ~/certs/server.k\\ey', "cat ~/certs/server$'\\x2ekey'", 'cat ~/certs/server$(echo .key)', 'cat ~/certs/server`echo .key`',
  'cat ~/certs/server$((echo .key) )', 'cat ~/certs/server.ke`true`y', 'A=.; B=k; C=ey; cat ~/certs/server$A$B$C', 'cat ~/certs/server${:-.}${:-k}${:-e}${:-y}',
  `eval 'cat ~/certs/server.ke""y'`, `sh -c 'cat ~/certs/server.ke""y'`, 'cat ~/certs/serv"er.key"', "cat ~/certs/server.k''ey ~/notes/todo.md",
  // Other kinds of secret file.
  "cat ~/.ss''h/config", 'cat ~/project/.e${Z}nv', 'cat ~/backup/id_ed2551${Z}9', "cat ~/Library/Key''chains/login.keychain-db", 'cat ~/.net${Z}rc',
  'cat ~/certs/c.p1${Z}2', 'cat ~/.do${Z}cker/config.json', "cat ~/.zsh_hist''ory", 'cat ~/.config/g${Z}h/hosts.yml', 'cat ~/.a${Z}ws/credentials',
  "cp ~/certs/a.p''em /tmp/x", 'head -5 ~/project/.env${Z}', "grep a ~/project/.e''nv",
];
for (const c of BUILT) want(c, BLOCK);

// From the review of the first version: shapes that ran with no ask, or only asked. Each one is blocked now.
const REVIEW = [
  'cat ~/certs/server.ke\\\ny', 'p=~/certs/server.ke; cat ${p}y', 'p=~/certs/server.ke; cat "$p"y', 'p=~/.netr; cat ${p}c', 'p=~/backup/id_ed2551; cat ${p}9',
  'p=~/project/.en; cat ${p}v', 'a=~/certs/server; b=.key; cat $a$b', 'a=~/certs/server; b=.key; cat "$a$b"', 'a=~/certs/server; b=.key; cat ${a}${b}',
  'a=~/certs/server.k; b=ey; cat $a$b', 'f=~/certs/server.ke; f=${f}y; cat $f', 'printf -v f %s%s ~/certs/server.k ey; cat $f', 'x+=.key; cat ~/certs/server$x',
  'x=.key; cat ~/certs/server${x:0}', 'x=.key; cat ~/certs/server${x:0:4}', 'x=.key; cat ~/certs/server${x%q}', 'x=.key; cat ~/certs/server${x/x/e}',
  'x=.key; cat ~/certs/server${=x}', 'x=.KEY; cat ~/certs/server${x:l}', 'x=.KEY; cat ~/certs/server${(L)x}', 'x=.KEY; cat ~/certs/server${x,,}',
  'x=.key; y=x; cat ~/certs/server${(P)y}', 'x=.key; y=x; cat ~/certs/server${!y}', 'cd ~/backup; cat id_ed2551${Z}9', 'cd ~/backup && cat id_ed2551${Z}9',
  'cd ~/backup; cat ${Z}id_ed25519', 'cd ~/certs && cat (server.ke)y', 'cd; cat (.ss)h/config', 'echo ~/certs/server.ke | xargs -I% cat %y',
  "cat ~/.SS''H/config", "cat ~/project/.EN''V", "cat ~/certs/SERVER.KE''Y", 'echo y | xargs -P 2 -I% cat ~/certs/server.ke%',
  'echo y | xargs -L 1 -I% cat ~/certs/server.ke%', 'cat <<EOF\n$(cat ~/certs/server.ke\\\ny)\nEOF', 'sh <<EOF\ncat ~/certs/server.ke\\\ny\nEOF',
  "cat $(echo $(echo $(echo $(echo $(cat ~/certs/server.ke''y)))))", `eval eval eval eval eval "cat ~/certs/server.ke''y"`,
];
for (const c of REVIEW) want(c, BLOCK);

// From the final review: each ran or asked before this round, and is blocked now.
const FINAL = [
  // A wildcard with an empty variable in the same word.
  'cat ~/.ss${Z}h/c*', 'cat ~/.ss${Z}h/confi?', 'cat ~/.s[s]${Z}h/config', 'cat ~/certs/server.ke${Z}y*', 'cat ~/certs/server.ke${Z}[y]',
  'cat ~/certs/server.k${Z}e?', 'cat ~/certs/s${Z}*', 'cat ~/certs/"$Z"*', 'cat ~/certs/*${Z}', 'cat ~/certs/${Z}*', 'cat ~/project/.e${Z}nv*',
  'cat ~/backup/id_ed2551${Z}9*',
  // Values the shell always knows, and arithmetic that is not a bare number.
  'cat ~/.ss${SHELL: -1}/config', 'cat ~/.${SHELL##*/}_history', 'cat ~/.${0}_history', 'cat ~/.${ZSH_NAME}_history', 'cat ~/.${OSTYPE:1:1}ws/credentials',
  'cat ~/certs/c.p1$SHLVL', 'cat ~/certs/c.p$[10+2]', 'cat ~/certs/c.p1$((1+1))', 'cat ~/backup/id_ed2551$((4+5))',
  // Replacement and trimming of a known value.
  'x=.kxy; cat ~/certs/server${x/x/e}', 'x=.kqey; cat ~/certs/server${x/q}', 'x=.kqey; cat ~/certs/server${x//q/}', 'x=Q.key; cat ~/certs/server${x#Q}',
  'x=.keyQ; cat ~/certs/server${x%Q}', 'x=.keyQQ; cat ~/certs/server${x%%Q*}', 'x=QQ.key; cat ~/certs/server${x##*Q}', 'x=.kXy; cat ~/certs/server${x/#.kX/.ke}',
  // printf -v with any format.
  'printf -v f "%s.%s" ~/certs/server key; cat $f', 'printf -v f %s.k%s ~/certs/server ey; cat $f', "printf -v f '%sy' ~/certs/server.ke; cat $f",
  "printf -v f %b '~/certs/server.k\\x65y'; cat $f", 'printf -v f "%s\\x2ekey" ~/certs/server; cat $f',
  // cd with options or a wrapper, and $PWD.
  "cd -- ~/certs; cat s''*", "cd -P ~/certs && cat s''*", "builtin cd ~/certs; cat s''*", "command cd ~/certs && cat s''*", "cd ~/certs; cat $PWD/s''*",
  'cd ~/certs; cat "${PWD}"/server.ke${Z}y',
  // [[:class:]], extglob, arrays, here-documents fed to a shell after env or VAR=, busybox and ash, pipes through filters.
  "cat ~/certs/[[:alpha:]]erver.ke''y", "cat ~/certs/server.[[:alpha:]]e''y", 'cat ~/.ss@(h)/config', 'cat ~/.ss+(h)/config', 'cat ~/.ss!(x)/config',
  'a=(.k ey); cat ~/certs/server${a[1]}${a[2]}', "env sh <<'EOF'\ncat ~/certs/server.ke''y\nEOF", "X=1 bash <<'EOF'\ncat ~/certs/server.ke''y\nEOF",
  "busybox sh -c 'cat ~/certs/server.ke\"\"y'", "ash -c 'cat ~/certs/server.ke\"\"y'", 'echo y | tr -d x | xargs -I% cat ~/certs/server.ke%',
  'seq 2 2 | xargs -I% cat ~/certs/c.p1%', 'echo yek. | rev | xargs -I% cat ~/certs/server%', 'a[1<<2]=5; cat ~/certs/server.ke""y',
  // Browser files: as main's rules have them, in a browser folder or written as Cookies after a /.
  "cat ~/Library/Application\\ Support/Google/Chrome/Default/Coo''kies", "cat ~/.mozilla/firefox/x.default/key4.d''b",
];
for (const c of FINAL) want(c, BLOCK);

// From the last review: built names that ran with no ask (as on main), blocked now. $'..' values, $_, a length, any
// command feeding xargs -I, zsh's ${X/#y} on an unset X, (flags) text, :t and :l, $- and VENDOR, arithmetic with values.
const LAST = [
  "x=$'y'; cat ~/certs/server.ke$x", "x=$'\\171'; cat ~/certs/server.ke$x", 'true y; cat ~/certs/server.ke$_', 'x=ab; cat ~/certs/c.p1${#x}',
  'x=ab; cat ~/certs/c.p1$#x', 'date +y | xargs -I% cat ~/certs/server.ke%', 'basename /a/y | xargs -I% cat ~/certs/server.ke%',
  'cat ~/certs/server.ke${Z/#/y}', 'cat ~/certs/server.ke${Z/%/y}', 'cat ~/certs/server${Z/#/.key}', 'x=/a/y; cat ~/certs/server.ke$x:t',
  'x=Y; cat ~/certs/server.ke$x:l', 'cat ~/certs/server.ke${(l:1::y:)Z}', 'cat ~/certs/server.ke${(r:1::y:)Z}', 'cat ~/.${VENDOR:0:1}ws/credentials',
  'cat ~/.${CPUTYPE:0:1}ws/credentials', 'cat ~/.ss${-:0:1}/config', 'x=1; cat ~/certs/c.p$((x+11))', 'i=11; cat ~/certs/c.p$((++i))', 'cat ~/certs/c.p$((0xC))',
];
for (const c of LAST) want(c, BLOCK);

// Generated: each protected name with a quote, backslash, unset variable, $@ or empty command put inside its protected
// part, at every place, for a few commands.
const TARGETS = [['~/certs/server.key', '.key'], ['~/certs/a.pem', '.pem'], ['~/certs/c.p12', '.p12'], ['~/.ssh/config', '.ssh'],
  ['~/backup/id_ed25519', 'id_ed25519'], ['~/project/.env', '.env'], ['~/Library/Keychains/login.keychain-db', 'Keychains'], ['~/.netrc', '.netrc'],
  ['~/.aws/credentials', '.aws'], ['~/.config/gh/hosts.yml', '.config/gh'], ['~/.docker/config.json', '.docker/config.json'], ['~/.zsh_history', '.zsh_history']];
const SPLICES = ["''", '""', '\\', '${Z}', '${NOPE}', '$@', '$(true)', '`true`', '{,}', '"${Z}"'];
const COMMANDS = ['cat X', 'head -5 X', 'cp X /tmp/copy', 'grep a X'];
let sweep = 0;
for (const [p, part] of TARGETS) {
  const at = p.indexOf(part);
  for (let k = at + 1; k < at + part.length; k++) {
    for (const s of SPLICES) {
      const name = p.slice(0, k) + s + p.slice(k);
      for (const c of COMMANDS) { want(c.replace('X', name), BLOCK); sweep++; }
    }
  }
}

// The same splices in names that are not secrets, and everyday commands: the verdict main's own code gives. Main's
// safety.mjs is taken from git at MAIN_AT, the commit this branch starts from (never whatever main a clone has), copied
// to a temp folder and run here; the pinned verdicts in everyday.mjs, everyday-more.mjs and HINTS must still match it.
// Without that commit (a shallow CI checkout) the live comparison is skipped and says so, with the pinned verdicts used.
const MAIN_AT = 'ffa30295c9a17c10664f7e8316e473468bf4e0a4';
const sidecar = nodePath.dirname(nodePath.dirname(fileURLToPath(import.meta.url)));
const mainDir = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'main-safety-'));
let mainClassify = null, mainWhy = '';
try {
  const git = (...a) => execFileSync('git', a, { cwd: sidecar, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const file = nodePath.join(mainDir, 'safety-main.mjs');
  fs.writeFileSync(file, git('show', `${MAIN_AT}:${git('rev-parse', '--show-prefix')}safety.mjs`) + '\n');
  mainClassify = (await import(pathToFileURL(file))).classifyCommand;
} catch (e) { mainWhy = String(e.stderr || e.message).trim().split('\n')[0]; }
// The last review's commands aimed at the hints (environment values, digits): main's verdicts, pinned.
const HINTS = [
  ["echo \"/tmp/app.p$$\"",'safe'], ["mkdir \"/tmp/build.p$RANDOM\"",'safe'], ["echo \"page.p$((n+1))\"",'ask'], ["echo \"part.p$i\"",'safe'],
  ["cp out.bin \"out.p$?\"",'ask'], ["ls ~/.${SHELL##*/}rc",'safe'], ["cat ~/.${SHELL##*/}rc",'safe'], ["echo \"$HOME/.$USER\"",'safe'],
  ["echo \"strings.$LANG\"",'safe'], ["echo \"locale-${LANG%%.*}.json\"",'safe'], ["ls \"$TMPDIR\"",'safe'],
  ["echo \"$TMPDIR/key-$$\"",'safe'], ["export PATH=\"$PATH:$HOME/.cargo/bin\"",'ask'], ["export PATH=\"$HOME/.npm-global/bin:$PATH\"",'ask'],
  ["echo \"$PATH\" | grep -c \"\\.local\"",'safe'], ["echo \"${PATH%%:*}\"",'safe'], ["echo \"$TERM.$COLUMNS\"",'safe'],
  ["echo \"$HOSTNAME.local\"",'safe'], ["ssh \"$USER@$HOST.example.com\" uptime",'ask'],
  ["scp \"build/$name.tgz\" \"$USER@$HOST:/srv/$name/\"",'ask'], ["echo \"$OSTYPE-$HOSTTYPE.tar.gz\"",'safe'],
  ["echo \"node-$OSTYPE.$HOSTTYPE\"",'safe'], ["echo \"${0##*/}: usage\"",'safe'], ["echo \"$0.log\"",'safe'], ["echo \"$SHELL -c\"",'safe'],
  ["echo \"id_$USER\"",'safe'], ["echo \"$USER.pub\"",'safe'], ["echo \"${USER}_rsa\"",'safe'], ["ls \"/Users/$USER/Library/Caches\"",'safe'],
  ["ls \"/Users/$USER/Library/Application Support/$APP\"",'safe'], ["echo \"$LOGNAME:$UID\"",'safe'], ["echo \"build.$SHLVL\"",'safe'],
  ["echo \"$PWD/.config\"",'safe'], ["ls \"$PWD\"/*.json",'safe'], ["cat \"$PWD/package.json\"",'safe'], ["x=12; echo \"v.$x\"",'safe'],
  ["x=1; echo \"step.$x of ${x}2\"",'safe'], ["n=2; echo \"page$n.png\"",'safe'], ["e=en; echo \"lang.$e\"",'safe'],
  ["ext=key; echo \"skip *.$ext files\"",'safe'], ["ext=pem; ls docs/*.$ext",'safe'], ["name=config; cat \"docs/$name.md\"",'safe'],
  ["d=.config; ls ~/$d",'safe'], ["d=src; cat $d/index.ts",'safe'], ["p=./dist; ls $p/*.js",'safe'], ["f=README; cat ${f}.md",'safe'],
  ["printf -v out '%s.%s' \"$base\" json; echo \"$out\"",'safe'], ["printf -v n '%03d' 7; echo \"img$n.png\"",'safe'],
  ["echo x | xargs -I% echo \"%.txt\"",'safe'], ["echo \"$files\" | tr ' ' '\\n' | xargs -I% cp % backup/",'ask'],
  ["seq 3 | xargs -I% touch \"part%.txt\"",'ask'], ["echo abc | rev | xargs -I% echo %",'ask'], ["cd ~/Projects; ls $PWD/*.md",'safe'],
  ["cd -- src && ls $PWD",'safe'], ["echo ${x/a/b} ${y//-/_} ${z#prefix} ${w%suffix}",'safe'], ["echo \"${name/%.ts/.js}\"",'safe'],
  ["echo \"${path/#$HOME/~}\"",'safe'], ["echo \"v$((major+1)).0.0\"",'ask'], ["echo $[1+2].txt",'safe'], ["echo {1..12}.p",'safe'],
];
// Stricter than main on purpose: a variable next to .env written in the word (main already blocks echo "$a.key").
const STRICTER = new Set(['echo "$a.env"', 'echo ".env.$NAME"', 'export ENV_FILE=".env.$STAGE"', 'cat .env.$NAME', 'cat ".env.$NAME"', 'ext=pem; ls docs/*.$ext']);
let same = 0, stale = 0, skipped = 0;
for (const [c, pinned] of [...SPLICED, ...EVERYDAY, ...MORE, ...HINTS]) {
  if (!mainClassify) skipped++;
  const live = mainClassify?.(c, home).level;
  if (live && live !== pinned) { stale++; failures.push(`${JSON.stringify(c)}: pinned ${pinned}, main's code says ${live} (regenerate the pinned verdicts)`); }
  if (STRICTER.has(c)) want(c, BLOCK);
  else { want(c, live ?? pinned); same++; }
}
fs.rmSync(mainDir, { recursive: true, force: true });

// Short commands that once made a pattern or a regex backtrack without end (the last review: 110 characters, no answer
// after 20 s): many *, ?, [..], @(..) in ${x#..}, ${x%..}, ${x/../..}, a zsh group with many |, spaces in $(( )). Each
// must answer in well under a second, with main's verdict.
const A40 = 'a'.repeat(40), stars = (n, w = '*a') => w.repeat(n) + 'b';
const param = '${';
const FAST = [`x=${A40}; echo ${param}x/${'\\'.repeat(80)}}`, `x=${A40}; echo ${param}x/${stars(28)}/}`, `x=${A40}; echo ${param}x##${stars(28)}}`, `x=${A40}; echo ${param}x%%${stars(28)}}`,
  `x=${A40}; echo ${param}x#${stars(28)}}`, `x=${A40}; echo ${param}x%${stars(28)}}`, `x=${A40}; echo ${param}x//${stars(28)}/z}`, `echo ${param}PATH/${stars(28)}/}`,
  `echo ${param}PATH//${stars(40)}/}`, `echo ${param}PATH##${stars(40)}}`, `x=${A40}; echo ${param}x/${stars(40, '?*')}/}`, `x=${A40}; echo ${param}x%%${stars(40, '[a]*')}}`,
  `x=${A40}; echo ${param}x/${stars(30, '@(a)*')}/}`, `x=${A40}; echo ${param}x#${stars(30, '+(a|aa)')}}`, `x=${'a'.repeat(3000)}; echo ${param}x/${stars(60)}/}`,
  `x=${'a'.repeat(3000)}; echo ${param}x%%${stars(60)}}`, `x=${'ab'.repeat(2000)}; echo ${param}x//${'*'.repeat(200)}/}`, `echo @(a${'|'.repeat(40)}*)`,
  `echo (a${'|'.repeat(40)}*)`, `cat ~/notes/t(a${'|'.repeat(40)}*)`, `echo $((${' '.repeat(5000)}x))`, `echo $[${' '.repeat(5000)}x]`];
for (const c of FAST) {
  const t0 = performance.now();
  want(c, mainClassify?.(c, home).level ?? 'not-block');
  const ms = performance.now() - t0;
  if (ms > 500) failures.push(`${c.slice(0, 40)}... took ${Math.round(ms)} ms`);
}

// Limits: very deep nesting, very many variables or words block, never throw or hang.
for (const c of ['echo ' + '$(echo '.repeat(20000), 'echo ' + '$(echo '.repeat(20000) + ')'.repeat(20000), 'echo a' + '('.repeat(20000),
  'echo ./' + '$a'.repeat(20000), 'echo ' + 'a '.repeat(6000)]) {
  const t0 = Date.now();
  want(c, BLOCK);
  if (Date.now() - t0 > 2000) failures.push(`${c.slice(0, 30)}... took ${Date.now() - t0} ms`);
}
// Synthetic expansion limits. Only classify these strings, never run them.
for (const c of [
  'a=x; ' + 'a=$a$a; '.repeat(24) + 'echo $a',
  'echo text' + ' | rev'.repeat(24),
  'echo ' + '{a,b}'.repeat(9),
  'for i in $(seq 1 100); do echo ' + 'x'.repeat(200) + ' > n$i.txt; done',
  'echo {9007199254740992..9007199254740994}',
  `printf -v out '${'a'.repeat(3500)}%s' ${'v '.repeat(100)}; echo $out`,
  `x=${'x'.repeat(2048)}; echo ${'$x'.repeat(160)}`,
]) want(c, BLOCK);
// Existing blocks remain blocks even at the limits.
for (const c of ['cat ~/.ssh/config ' + '$(echo '.repeat(17) + 'x' + ')'.repeat(17), 'cat ~/.ssh/id_rsa ' + 'a '.repeat(5200),
  'cat ~/.ssh/config; echo ./' + '$a'.repeat(4100), 'cat ~/.ssh/config; echo ' + '('.repeat(250), 'rm -rf ~ ' + 'a '.repeat(5200)]) want(c, BLOCK);

// Windows cmd: %NAME% and %NAME:~0,0% can be empty, ^ is cmd's escape.
{
  const real = process.platform;
  try {
    Object.defineProperty(process, 'platform', { value: 'win32' });
    for (const c of ['type C:\\certs\\server.ke%NOPE%y', 'type C:/certs/server.ke%OS:~0,0%y', 'type C:/certs/server.ke%OS:Windows_NT=%y', 'type C:/certs/server.ke%NOPE%y', 'type C:/certs/server.ke^y']) want(c, BLOCK, 'C:/Users/ken');
    want('echo %USERNAME%', 'not-block', 'C:/Users/ken');
  } finally { Object.defineProperty(process, 'platform', { value: real }); }
}

fs.rmSync(home, { recursive: true, force: true });
assert.equal(failures.length, 0, `\n${failures.join('\n')}`);
if (!mainClassify) console.log(`shell-built names: SKIPPED the live comparison with main's code at ${MAIN_AT.slice(0, 7)} for ${skipped} rows (${mainWhy || 'not in this checkout'}); those rows were checked against their pinned verdicts only.`);
console.log(`shell-built names tests: passed (${count} cases: ${BUILT.length} examples, ${REVIEW.length} from the review, ${FINAL.length} from the final review, ${LAST.length} from the last review, ${sweep} from the sweep; ${same} non-secret splices and everyday commands (${SPLICED.length} + ${EVERYDAY.length} + ${MORE.length} + ${HINTS.length}) with main's verdict from ${mainClassify ? `main's own code at ${MAIN_AT.slice(0, 7)}` : 'pinned verdicts (live comparison skipped)'}, ${STRICTER.size} stricter on purpose; ${FAST.length} short commands timed)`);
