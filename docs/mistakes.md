# Process mistakes register

Every recorded pattern of mistake made while building this codebase, not in
it — a wrong assumption, a dangerous shortcut with a tool, a check skipped
under momentum. An entry here is a **caught pattern, not an accusation**:
mistakes happen in any fast-moving build, and this file is what turns one
into a rule instead of a repeat.

The practice comes from `console.remitso`, where the register has been running
since SD-1085. This is the frontend copy, seeded from the localisation work of
11–13 September 2026.

## Working rules

1. **A mistake is flagged the moment it is found**, by whoever finds it —
   not batched, not softened. State what happened plainly.
2. **The immediate instance is fixed in the same PR or session it is found
   in.** This register is never a substitute for the fix, only a record that
   stops the *pattern* recurring.
3. **The SOP must be concrete and checkable** — a step, a test, a naming
   convention, a specific habit. "Be more careful" is not an SOP and does not
   get an entry.
4. **The register is skimmed before a brand deploy**, because a brand push is
   a deploy and these are the mistakes that survive a green suite.
5. Entry ids (`PM-<n>`) are never reused.

Entry format: **What happened** · **Root cause** (the real mechanism, not a
character judgement) · **Cost or risk** · **SOP** (the concrete rule now in
force) · **Status** (`open` — SOP proposed, not yet proven; `adopted` — SOP
has held under a repeat opportunity; `superseded` — replaced by a sharper
rule, with the successor named).

---

## PM-001 — A guard reported nothing and was believed

**What happened:** `i18n-script-sweep.py` reported zero literals in both
repositories and the migration was called complete on that basis. Two of its
rules used `\s*` to mean "beside", and `\s*` crosses a newline, so
`return 'Sold out'` matched on the `n` of `return`. Every returned sentence in
every script block was invisible — which is how a computed label is written.
Corrected, the same sweep found 25 literals on tranxfa and 32 on the sister
white-label.

**Root cause:** a rule that rejects too much reports success. Nothing
distinguishes "found nothing because there is nothing" from "found nothing
because I cannot see it", and a green result reads the same either way.

**Cost or risk:** two repositories reported clean while full of English; the
claim was repeated to the user before it was tested.

**SOP:** when a check reports nothing, do not report that as a result until the
check has been proven able to fail — reintroduce the thing it catches, **in the
shape real code uses**. `return 'copy'` was the shape nobody tried. Copy the
file first, break it, watch it go red, restore from the copy, watch it go green.

**Status:** adopted — every guard added since has been proven to bite before
being trusted, and two of them failed that proof first time.

---

## PM-002 — A check verified the wrong property

**What happened:** the catalogue guard proved every key a component asks for
exists. It never proved the component could reach `t`. A sweep replaced literals
with `t(...)` calls and did not add `const {t} = useI18n()`, so four files per
repository threw `ReferenceError: t is not defined` — on the dashboard, the
transaction list, the wallet, the wallet statement, recipient cards, device
cards, the KYC toasts and sign-up. 1493 and 1815 tests stayed green over it.

**Root cause:** the guard answered a question adjacent to the one that mattered.
"The key exists" and "this renders" are different claims, and no spec rendered
the branches that threw.

**Cost or risk:** a crash on the most-visited screens in the app, shipped and
live, found by clicking a recipient rather than by any check.

**SOP:** when adding a guard, write down the property it proves in one sentence,
then ask what a customer could still hit that the sentence does not cover. If
the answer is "a crash", that is a second guard, not a footnote.

**Status:** adopted — `tests/i18n-catalogue.spec.js` now also asserts that every
`t(` call can reach a `t`, and that every catalogue compiles.

---

## PM-003 — A hand-written list silently under-covered

**What happened:** `tests/i18n-catalogue.spec.js` iterates a hand-written
`MIGRATED` array. `HotelAvailability.vue` and `HotelCancellationBadge.vue` were
never in it, so the guard passed while never looking at them. The copy in them
was found by correcting a sweep, not by the guard whose job it was.

**Root cause:** a list you type goes stale, and the test keeps passing while
covering less than it claims. Nothing in the test knows what it is not looking
at.

**Cost or risk:** a guard that reads as complete coverage and is not; the gap
grows silently with every new file.

**SOP:** give a hand-written list a **discovery arm** — a second assertion that
the list matches reality. See `.claude/skills/fitness-tests`.

**Status:** adopted — `MIGRATED` has both arms: nothing under `src/` may be
absent from it, and nothing in it may name a file that no longer exists. The
twenty-five components the first arm found were read and added; both arms were
proven to fail before being trusted.

---

## PM-004 — A bulk rename overwrote a key on an untouched screen

**What happened:** renaming auto-generated catalogue keys, `travel.starRating`
was chosen for a new message `{rating}-star`. A key of that name already existed
holding `Star rating`, a filter heading on a screen the ticket never touched.
The rename overwrote it.

**Root cause:** writing a key by name without checking the name was free. The
catalogue is one namespace shared by every screen.

**Cost or risk:** a wrong word on an unrelated screen, invisible in the diff of
the screen being worked on.

**SOP:** before writing a catalogue key by hand, assert the name is free. Where
several are renamed at once, check **every** target before writing **any** of
them, so a collision stops the batch instead of landing half of it.

**Status:** adopted — the sister white-label's side of SD-1117 checks all
targets first, and the render check caught the tranxfa instance before it
shipped.

---

## PM-005 — A pattern edit changed meaning and still parsed

**What happened:** porting SD-1074 to the sister white-label, two ad-hoc
pattern scripts edited source instead of reading it. One tagged **every**
route `PRODUCT.HOTELS`, including the wallet routes, because it guessed the
block from its first 200 characters. Another, a blanket `'] : []),' → ']),'`,
closed the wrong array spreads and left `/wallet/statement` outside its own
array. Both were found by reading the output afterwards.

**Root cause:** a pattern edit is fast and reviews as one line. A **wrong**
pattern edit reviews as one line too, and neither a build nor a test suite
distinguishes them: the first was valid code with the wrong meaning, the second
still parsed.

**Cost or risk:** silent semantic change across many files at once, in a diff
that looks small.

**SOP:** source files are read and edited one at a time. No `sed`, no `re.sub`,
no blanket `str.replace`, no scripted rewrite across a set of files. This is in
`CLAUDE.md` and it is why the eight Python tools were deleted (SD-1131).

**Status:** adopted — the rule is at repository level and the tooling that
encouraged the habit is gone.

---

## PM-006 — A finding was reported from a grep run against the wrong repository

**What happened:** the recipient-avatar defect was reported as affecting both
repositories, with `bg-yellow-500` and `bg-green-500` "missing from the sister
white-label's built CSS". That build never used those classes: it had a literal
lookup map using `bg-warning-500` and `bg-success-500`, which Tailwind could
see. The grep had run tranxfa's class names against the sister white-label's
stylesheet.

**Root cause:** a search for the names one repository uses, executed against the
other, returns zero and zero reads as confirmation.

**Cost or risk:** a confident, wrong statement in a ticket and to the user; a
fix proposed for a repository that did not have the defect.

**SOP:** when confirming a finding in the sibling repository, derive the search
terms from *that* repository's source, not from the first one's. A cross-repo
claim needs the same evidence twice, gathered twice.

**Status:** adopted — the correction is recorded in SD-1120's closing note and
in the sister white-label's own pull request, rather than only being quietly
fixed.

---

## PM-007 — A merged pull request was taken as proof the code was on main

**What happened:** three stacked pull requests were reported merged. Two of them
had been merged into their stack bases rather than into `main`, so the whole
stack sat on the bottom branch and the sister white-label's `main` had none of
it — while GitHub showed two of the three as merged.

**Root cause:** merging a stack top-down lands each PR in the branch below it.
"Merged" is true of the pull request and says nothing about `main`.

**Cost or risk:** a ticket closed, and work reported as shipped, while `main`
did not have it.

**SOP:** after any merge, confirm the commit is on `main`:
`git merge-base --is-ancestor <sha> origin/main`. Never close a ticket on a
merged badge alone.

**Status:** adopted — every merge since has been checked this way, and it caught
a second instance the same day.

---

## PM-008 — A brand's own branch was used as a pull request's head

**What happened:** promoting one brand's `<brand>_staging` to its
`<brand>_production` was done by opening the pull request with
`head: <brand>_staging`, `base: <brand>_production` directly. GitHub shows a
"Delete branch" button after every merge, on every pull request, regardless
of the repository's `delete_branch_on_merge` setting - it does not know the
staging branch is a long-lived deploy branch and not a spent feature branch.
It was clicked without a second thought, four seconds after the merge, and
that brand's staging Amplify app was left with no branch to build from. No
commit was lost - only the branch pointer - and it was recovered by pushing
the recorded merge commit's `head` sha back onto
`refs/heads/<brand>_staging`. It could as easily have been the production
branch, with no recorded sha to recover it from.

**Root cause:** a pull request's head branch reads as disposable to GitHub's
own UI, no matter what it is named or how long it has stood. Nothing about
opening the PR distinguished a brand's own environment branch from an
ordinary `feature/*` or `chore/*` branch.

**Cost or risk:** a live deploy branch deleted by muscle memory, and the
narrow miss of taking down a brand's actual production Amplify app the same
way, with no ticket or PR recording its last commit to recover from.

**SOP:** a long-lived environment branch (`<brand>_staging`,
`<brand>_production`, and `main` itself) is **never the head of a pull
request**. A promotion between two of them goes through a disposable
`via/<slug>` branch instead: cut the via-branch from the source environment
branch (or merge the other side into it), open the PR with the via-branch as
head and the target environment branch as base, and only the via-branch is
ever offered up for deletion after the merge. This is already how an ordinary
`chore/*` or `feature/*` promotion into a brand's staging branch works, per
`docs/tenant-branches.md`'s porting steps - the gap was promoting
**staging into production**, where the habit had been to treat the staging
branch itself as the thing to open the PR from.

**Status:** open - proposed after the one recovery above; not yet proven under
a repeat staging-to-production promotion.

---

## PM-008 — A build was verified on a working tree the commit did not match

**What happened:** merging `main` into one brand's staging branch (PR #184,
SD-1218) brought in main's stock `login.jpg` and `signup.jpg`. The follow-up commit
`bef26ca` was meant to point `SignInView.vue` and `SignUpView.vue` at the
brand's `login.png` and `signup.png` and delete the JPEGs. Only the deletions
were committed. The commit message and the PR body both described the view
change, and the PR reported `npm run build` exit 0. Amplify then failed both
that brand's staging and production branches on
`Rollup failed to resolve import "/images/backgrounds/signup.jpg"` (SD-1239).

**Root cause:** the build and the suite ran in the working tree, which had the
edited views. The commit did not. A green check proves the files on disk, not
the commit that gets pushed, and a commit message describes what was intended
rather than what was staged.

**Cost or risk:** two of that brand's deploys failed, and no fix could reach that
brand until this was repaired. Had the missing file been one Vite does not
resolve at build time, it would have shipped as a broken image with a green
build.

**SOP:** before opening a pull request into a brand branch:
1. `git status --short` is empty, so nothing verified is left out of the commit.
2. The build and `npm test` run on a clean checkout of the commit itself
   (`git worktree add --detach <dir> HEAD`, then `npm ci`), not in the tree it
   was made in.
3. For every asset the branch deletes, `git grep -n <path> HEAD -- src index.html`
   returns nothing.

**Status:** open — adopted for SD-1239's own fix, which was built and tested
from a clean export of the index.

---

## PM-009 — Advice was written around a backend message nobody had read

**What happened:** the transfer wizard appended "Change the amount and confirm
again." to the console's `payment_amount_collides` message (SD-1111, moved to
the catalogue by SD-1193). The console's message already ends "...or send a
slightly different amount.", so every customer who hit it was told the same
thing twice. SD-1251's first draft repeated the pattern for the new
`account_held` reason, appending "Pay or cancel that payment, or try again in
an hour" after a message that already says "Please pay or cancel it, or try
again in an hour." Both were green: the specs asserted our own invented
messages, never the console's.

**Root cause:** the advice was designed from the handout's description of the
refusal, not from the words the console actually sends. A spec written with a
made-up `message` can only prove our concatenation, never what the customer
reads.

**Cost or risk:** a duplicated instruction on the last screen before money
moves. It is harmless-looking, which is why it survived two tickets, and it
would have doubled again for every new reason.

**SOP:** before writing any copy that is shown next to a backend `message`:
1. Read the console's wording for every variant of that refusal
   (`git grep -n '<message key>' origin/develop -- lang`), in every language
   it ships.
2. Specs for that refusal use the console's wording verbatim, not a
   placeholder, so a duplicated sentence is visible in the assertion.
3. Default to showing the backend `message` alone. The app's own sentence is
   for a refusal that arrives without one.

**Status:** adopted — SD-1251 shows the console message alone and keeps its own
wording, chosen by `reason`, as the fallback. Its specs use the console's text.

---

## PM-010 — A passing count was read from a test run that had failed

**What happened:** while building SD-1269 the suite was run many times, and each
time only the summary line was read: `Tests  2195 passed`. Two new cases in
`tests/transfer-confirm-refusals.spec.js` rendered a component that needs a
router in a screen mounted without one. Vitest reported four unhandled errors
and **exited 1**, and it still counted every test as passed, because the errors
landed after the assertions had run. The change was staged, reviewed and
committed as green. PM-008's clean-checkout step caught it before the PR, only
because that step prints the exit code.

**Root cause:** the output was piped through `grep` for the summary line, which
throws away both the exit code and the "Unhandled Errors" block. `CLAUDE.md`
already says "verify by exit code"; the habit of grepping a long log made that
rule quietly not apply.

**Cost or risk:** a red CI run on a PR described as green, or worse, a real
fault hidden the same way. Vitest's own warning says unhandled errors "might
cause false positive tests".

**SOP:** every suite run that a claim rests on records the exit code, not only
the count:
```bash
npx vitest run > "$SCRATCH/test.log" 2>&1; echo "exit=$?"
grep -E "Tests |Test Files|Unhandled" "$SCRATCH/test.log"
```
"N passed" is reported only beside `exit=0`. A count with a non-zero exit is a
failed run, whatever the count says.

**Status:** open — adopted during SD-1269; to be confirmed on the next ticket.

---

## PM-011 — A comment explaining a fix was served to every customer

**What happened:** SD-1736 removed the vendor's name from everything a brand's
customers see. To explain the new `<title>%VITE_APP_NAME%</title>`, the change
put an HTML comment above it in `index.html`. The comment named the vendor and
said six brands had shipped its title. The guard written for the ticket checked
the title, the templates and the catalogues, and it passed. Vite serves
`index.html` with its comments, so the comment reached the page source of four
staging sites, among them the site of the client who had asked for the name to
go. It was found two days later, on 9 Dec 2026, by reading the served page
before closing the ticket.

**Root cause:** a comment was taken to be invisible everywhere because it is
invisible in a template. Vue's compiler drops template comments from a
production build, and the guard's template arm strips them for that reason.
`index.html` is not compiled that way, and nothing in the guard or the review
told the two apart.

**Cost or risk:** the leak the ticket existed to remove, in the page source of
the client who raised it. The comment also told any reader that the app serves
several brands.

**SOP:**
1. A comment in `index.html`, or in anything under `public/`, is copy a
   customer can read. Explain such a change in the commit message or the spec,
   not in the served file.
2. A guard for "customers never see X" reads a served file whole, comments
   included, unless it names the build step that removes them.
   `tests/white-label.spec.js` now reads all of `index.html`.
3. Before closing a ticket about what customers see, read the live page source
   (`curl` the page and the bundle it loads), not only the page as rendered.

**Status:** open — adopted on 9 Dec 2026, during SD-1736.

---

## PM-012 — A push re-created a branch GitHub had just deleted

**What happened:** on 9 Dec 2026 a fix was pushed to the head branches of two
open production promotions, so neither would ship the comment PM-011 describes.
One of them had been merged 42 seconds after main's fix, and GitHub had deleted
its branch. The push re-created that branch with the fix on top. The check made
before pushing compared the new commit's parent with `origin/<branch>`, and that
ref still pointed at the old head: `git fetch` without `--prune` keeps a
remote-tracking ref after the branch is gone. That brand's production served
the comment for about five minutes. The re-created branch was deleted, and the
fix went out as its own pull request.

**Root cause:** a stale remote-tracking ref looked like a live branch, and
nothing asked GitHub whether the pull request was still open.

**Cost or risk:** a deploy went out without a fix it was believed to carry, and
a stray branch could have been opened as a second promotion.

**SOP:** before pushing to an existing pull request's head branch:
1. `git fetch --prune origin`, then compare against
   `git ls-remote origin refs/heads/<branch>`, not the cached ref.
2. `gh pr view <n> --json state -q .state` must print `OPEN`.
3. If it merged in the meantime, ship the change as its own pull request,
   from a new branch cut from the base branch's tip.

**Status:** open — adopted on 9 Dec 2026, during SD-1736.

---

## PM-013 — A word-boundary guard read text that the DOM had run together

**What happened:** SD-2438 added a guard that no fare ever draws the airline's
brand code, written as `expect(wrapper.text()).not.toMatch(/\bLT\b/)`. The
probe drew the code in a span beside the name, and the guard stayed green.
`wrapper.text()` is the element's `textContent`, which joins neighbouring
elements with nothing between them: the name "Lt" and the code "LT" read
"LtLT", so `\b` never matched. A guard against "No refund" would have missed
it the same way, run into the next line's icon name as "No refundinfo".

**Root cause:** the text a guard reads is not the text a customer sees. Vue's
whitespace handling drops a space that sits alone at the start of an element,
and an icon drawn as a font ligature is a word in the DOM. A word boundary
over joined-up text fails in the direction that reports success.

**Cost or risk:** a guard that passes over the very thing it exists to stop.
It was caught only because the guard was probed before it was trusted
(PM-001).

**SOP:** a guard that looks for a word in rendered markup reads each DOM text
node on its own - a `TreeWalker` with `NodeFilter.SHOW_TEXT`, as
`textNodes()` in `tests/flight-fares.spec.js` does - as well as, never instead
of, the whole text. The probe for it draws the forbidden word in its own
element beside another word, which is the shape real markup takes.

**Status:** open — adopted in SD-2438; to be confirmed on the next guard that
reads rendered text.

---

## PM-014 — A guard against a call missed the same call made optionally

**What happened:** SD-2450 added a guard that the flight filters never read a
time in the browser's zone. Its first version matched `.tz(`, and a probe
that made the same call optionally, `.tz?.(`, passed it. The
same miss happened before: the analytics rule matched `fbq(` and not
`fbq?.(`. Twice is a pattern, not a slip.

**Root cause:** a source guard is written against the call the author
imagines, and optional chaining is a second spelling of every call. A regex
for `name(` does not match `name?.(`, and nothing fails to say so.

**Cost or risk:** a guard that stays green over the very call it forbids, in
the shape newer code most often takes.

**SOP:** a guard that forbids a call matches `name(?:\?\.)?\(`, and its probe
breaks it both ways: once as `name(` and once as `name?.(`. Both probes must
turn it red before it is trusted (PM-001).

**Status:** open — adopted in SD-2450; to be confirmed on the next source
guard.

---

## PM-015 — A scrub list named fields, not the object

**What happened:** `tests/fixtures/README.md` lists how a capture is scrubbed
before it is committed. For the account a customer pays into, it named one
field: "The account number of a real receiving account replaced with
`123456789`." The captures walked on a staging installation between 19
September and 17 October 2026 followed that list exactly. The account number
was replaced. The same account's BSB and its holder's name, a company name,
stayed as captured, and so did every `payment_reference`, in eleven fixtures.
The same references were repeated, also as captured, as `transaction_number`,
`shared_reference` and a refusal's `held_by.reference` in the fixtures, in two
lines of the README and in three specs' assertions. Two of the transfer
captures also kept the staging recipient's name and bank account, which the
list did name: applied by hand, it missed them. The holder's name was also a
brand's, which broke a second rule: main names no brand. A person reading the
fixtures found it. No check could have.

**Root cause:** the list named fields, each added when somebody noticed it. A
list of fields covers what its author thought of, and the next capture brings
a field nobody did. The unit that holds a bank detail is the object,
`client_payment_account`, and each of its attributes is as sensitive as the one
the list named. Nothing compared the list with the payloads:
`tests/fixtures-contract.spec.js` asserted only the two things the list was
first written for (AWS keys and local paths), so a green suite read as
"scrubbed".

**Cost or risk:** a real collecting account's BSB and holder, and real payment
references, in the working tree of the mainline every brand branch is cut from,
so any brand branch that merges main carries them. A brand's company name was in
that mainline too. The sister white-label and `remitso-frontend-v2` held the
same captures, and one of v2's also held the collecting PayID; all three were
redacted the same day. Git history still holds them: redacting the working tree
stops the spread but does not remove them.

**SOP:**
1. A capture redacts whole objects, never a list of fields: every attribute of
   every `client_payment_account`, and every `payment_reference` wherever it
   sits. Account Name becomes `Test Collections Pty Ltd`, BSB `000-000`,
   Account Number `123456789`. Any other value keeps its shape, with every
   letter `X` and every digit `0`. The sister white-label's copies use the same
   placeholders.
2. Before a capture is committed, search the whole repository for each original
   value it replaces, and replace every place it repeats: a `transaction_number`,
   a `shared_reference`, a `held_by`, the README's prose or a spec's assertion.
3. `tests/fixtures-redaction.spec.js` walks every JSON file under
   `tests/fixtures` and fails, naming the file and field, on an account
   attribute or payment reference that is not a placeholder.
   `tests/white-label.spec.js` fails on a brand's name in any file except the
   deploy ledger and the branch map. Both were proven to fail before being
   trusted (PM-001).

**Status:** open — adopted on 25 Dec 2026 for the eleven fixtures; to be
confirmed on the next capture.

---

## PM-016 — A later change undid a fix, and no test noticed

**What happened:** on 1 September 2026 `Calculator.vue` was fixed so that an
amount typed just before Enter was priced before it was saved: `saveQuote()`
awaited `sentAmountUpdated()`, which awaited the new quote. The fix came with
no test. On 8 September the amount fields were given a 300ms debounce, so
`sentAmountUpdated()` only started a timer. `saveQuote()` still awaited it, got
an answer at once, and saved the quote for the previous amount. Typing 250 over
100 and pressing Enter started a transfer for 100. It was found by reading on
25 December, while another feature was built on the calculator.

**Root cause:** the function kept its name, its `async` and its callers while
what it waited for changed. `await` on a function that returns nothing is
legal and silent, so the caller still read as correct. The debounce came with
its own tests, about how many requests go out. The specs that did submit the
form typed nothing first, so none of them met the changed path.

**Cost or risk:** a customer could start a transfer for an amount they had
already replaced. The next screen shows the amount, which is the only thing
that stood between that and paying it. The code was on main for over three
months and reached the brands' production branches.

**SOP:**
1. A bug fix ships with a test that fails without it. The test is run on the
   old code first, and the pull request says it failed there.
2. A change to when a function does its work (a debounce, a timer, a queue, a
   request moved to the background) starts with a search for every caller that
   awaits it. Each one is moved to the call that does the work.
3. A function that only starts a timer is not `async`, so there is nothing for
   a caller to wait on by mistake.

**Status:** open — adopted in the fix, `tests/calculator.spec.js`; to be
confirmed on the next change of timing.

---

## PM-017 — A test read an earlier call as the new one

**What happened:** a test in `calculator.spec.js` typed an amount, submitted
the form and checked the last request for a price. The next commit let a submit
end with a message and no request. The test then read the request that typing
had made, found the amount it expected there, and passed. With the code it
covers removed, it still passed. Repeating the deliberate breaks of the first
commit on the finished code showed it, on 25 December 2026, before either
commit was pushed.

**Root cause:** `mock.calls.at(-1)` is the last call ever made, not the call the
action under test made. The two were the same until the action could end without
making one.

**Cost or risk:** a guard that looks alive and guards nothing. The full suite
was green, and only the repeated breaks told them apart.

**SOP:**
1. A test that checks what an action sent clears the mock just before the action
   and asserts how many calls it made, then reads the call.
2. When a branch gains a second commit in the same code, the deliberate breaks
   of the first are run again on the result, not only the new ones.

**Status:** open — adopted in `tests/calculator.spec.js`; to be confirmed on the
next change with more than one commit.

---

## PM-018 — Brand names went into main's commit messages and PR text

**What happened:** the ledger pull request for SD-2391 (#438) named brands in
its commit message and its description on main. On 25 December 2026 the ledger
commit and pull request for the calculator ports were written the same way.
`docs/deployments.csv` may name brand branches; the commit and the pull request
around it may not. The second was caught when a check on the push stopped it,
and rewritten before anything left the machine. The first is on main.

**Root cause:** `tests/white-label.spec.js` reads the files in the tree. A
commit message and a pull request description are not files in the tree, so
nothing reads them. Ledger work names a brand on every line, and the text
written around it drifted into doing the same.

**Cost or risk:** a commit on main reaches every brand branch with the next
catch-up, and its message tells anyone who reads that brand's history who else
runs on this code. That is what the white-label rule exists to prevent.

**SOP:**
1. A commit message or pull request description for main is written to a file
   first. Before `git commit -F` or `gh pr create --body-file`, the `BRANDS`
   patterns from `tests/white-label.spec.js` are run over that file with
   `grep -iE`, and it goes out only when nothing matches.
2. Where the text has to say where something happened, it says "one staging
   site" or "one brand's production", as the code comments do, and leaves the
   name to the ledger line.

**Status:** open — adopted for the calculator ledger pull request; to be
confirmed on the next ledger pull request.
