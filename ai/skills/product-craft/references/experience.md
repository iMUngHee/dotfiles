# Experience

The request describes what the owner thought to mention. This step works out the rest before
the build does: first by aiming at what the obvious design cannot reach, then by holding lists
against the answer. In that order, because a list asks only about the rows somebody already
thought of, and a filled cell looks settled even when its answer is wrong.

In Audit mode, use sections 2 to 5 as checks without writing to the contract. Include gaps
and unresolved questions in the reply.

## 1. A goal for the person using it

Before naming a screen, set the out-of-reach target from the side of the person using it: not
"easier to start" but "somebody who has never seen it finishes in ten seconds without reading a
line". A modest goal is met by rearranging what the request listed; this one only by removing
something everybody took for granted.

To find it, write half a page about one person with their own material at its real size: opening
it, being interrupted, coming back the next day. Where the owner complained, or else where this
person most often waits, hunts or needs something explained, is where the goal goes. Write down
in which situation, and what is seen there when it is reached, as something you can check
yourself: a capture, a walk through the build, a count of steps or seconds. A number taken in
another situation does not count. Whether it is understood, a new reviewer shows (`review.md`,
step 5).

Then ask once whether the goal is unreasonable and what it would cost the person, and write down
the best argument against it. Keep the part of the goal that survives, and design the answer that
reaches it before any reasonable one. Ask of everything assumed so far whether the goal survives
it:

- **How many** screens, items, languages? What if there are fifty times as many, or one?
- **What is always in front of them**, and what do they have to go and fetch?
- **What stands between opening it and seeing something?** Choosing a file, importing and
  setting up are steps to remove, not features to design.
- **What is still there tomorrow**, and what has changed without them?
- **Which two situations look alike and must end differently?** Ticks on Monday and Tuesday and
  ticks on Monday and Wednesday are both two; only one is a streak.

The owner's data and the host ceiling stay fixed. Where the goal pulls against something the
owner said, keep what they were after and put the choice first in **Decided for you**. Record the
goal, the argument against it and what was dropped to reach it, and after the review how far the
build got. Only then name the screens, how they connect and what dominates each.

## 2. What the goal left out: objects × actions

Now look for gaps. List every **object** a user can see or act on, the nouns of this app: a
book, a bookmark, a page, a job, a message, a setting. For each, ask what people expect to do to
such a thing, and look beyond the reference screenshots to related screens and help. Keep the
columns that could apply and add those the domain brings (play, share, export, pin, retry).

| Object | Create / add | Open / explain | Rename / edit | Delete / remove | Move / sort | Find / filter | Select / let go | Undo | By mouse | By keyboard |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |

- `yes` — with where it lives **on screen**. A shortcut or modifier-click may be an extra
  route, never the only one. By keyboard means reachable by focus and a key that is shown
  somewhere. An undo the operating system provides (the system trash) is
  `no — <where it can be recovered>` unless the screen offers the way back.
- `no — <reason>` — a known constraint, or an explicit scope decision.
- `open — <question>` — support unknown. Name what would settle it, the answer you work with
  meanwhile and what changes under the other, in Open Questions.

**Read every `yes` against the goal.** One that makes the user attach, switch or look elsewhere
for what the goal needs in front of them is a gap, however complete the row looks.

For each main action, ask what changes with the actor, permission, device or entry point; with
one object, a group or a mix; with the object's state, including hidden, finished or not yet in
effect; with a setting, limit or plan; and when it affects someone else or removes related data.
Record the variants that change what the user can do. Then check:

- **Destructive actions** say what is lost and either confirm or offer undo.
- **Siblings**: actions the owner's related apps have for the same kind of object.
- **References**: what is common to all of them is table stakes.

The contract keeps the rows for the objects in scope. They follow the design: when a better
answer to the goal turns up, change them.

## 3. Journeys

The task in the goal is the first journey, J1, coming back the next day included. Then use the rows
and states to enumerate every other reachable scenario in scope: entry points, choices, and
outcomes through to completion, exit or recovery. Cover first use, empty and populated data,
permissions, validation, failure, retry, cancel, and back or resume wherever they apply. Link a
path that rests on an assumption to its open question, and write shared steps once.

For build work, record each distinct path as numbered steps a person or an agent can replay:

```text
J1b — Recover when the folder cannot be read
1. Follow J1 through step 2 with a folder the app cannot read.
2. Import fails → the app names the folder and offers to choose another.
3. Choose a readable folder → progress resumes, then follow J1 from step 3.
```

Walk each step once now, before anything is built:

1. Does the user know what they are trying to do here?
2. Can they find the control that does it?
3. Does the control say it will do that?
4. After acting, can they tell it worked — and what to do next?

Resolve each "no" in the design and log any choice you make for the owner under
**Decided for you**. Record why any apparent path is unreachable or out of scope.

## 4. States

For each screen, name what it shows when it is: empty for the first time, empty after a
filter, loading, partly loaded, failed, full of long or numerous content, and mid-action
(saving, importing). Give the words it shows and the way out.

Open the owner's largest real material once now, read-only, and write down its numbers: how many
items, the longest name, how long it takes. Use a copy of it, or content of that size, from
here on — in candidates, in the build's fixtures and in the review. A screen designed for three
tidy sample rows is not designed.

## 5. Component baselines

For every kind of component the surface uses, apply `component-baselines.md`. Those are the
things nobody requests and everybody notices missing.

## 6. Decided for you

Collect every choice made without the owner into one list, ten lines at most, most
consequential first:

```text
Decided for you
- Recent list keeps 200 items, oldest dropped. (no limit was stated)
- Removing a bookmark has one-step undo instead of a confirmation.
```

Place the list as specified in Reporting in `../SKILL.md`. Do not treat choices as settled or
hold the work waiting for answers when the owner is away — decide, list, continue. Ask first
only when a choice would change what the app is for, lose data, or be expensive to reverse.
