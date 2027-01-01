# Experience

The request describes what the owner thought to mention. Work out the rest before the build does:
first aim at what the obvious design cannot reach, then hold lists against the answer. In that
order, because a list asks only about the rows somebody already thought of, and a filled cell looks
settled even when its answer is wrong.

In Audit mode, use only sections 2 to 5, as checks and without writing to the contract. Put gaps and
unresolved questions in the reply.

## 1. A goal for the person using it

Before naming a screen, set an out-of-reach target from the side of the person using it: not
"easier to start" but "somebody who has never seen it finishes in ten seconds without reading a
line". A modest goal is met by rearranging what the request listed; this one only by removing
something everybody took for granted.

To find it, write half a page about one person with their own material at its real size: opening
it, being interrupted, coming back the next day. Put the goal where the owner complained, or else
where this person most often waits, hunts or needs something explained. Write down in which situation
it holds and what is seen there when it is reached, as something you can check yourself: a capture, a
walk through the build, a count of steps or seconds. A number taken in another situation does not
count. Whether it is understood, a new reviewer shows (`review.md`, step 5).

Then ask once whether the goal is unreasonable and what it would cost the person, and write down
the best argument against it. Keep the part that survives, and design the answer that reaches it
before any reasonable one. Ask of everything assumed so far whether the goal survives it:

- **How many** screens, items, languages? What if there are fifty times as many, or one?
- **What is always in front of them**, and what do they have to go and fetch?
- **What stands between opening it and seeing something?** Choosing a file, importing and
  setting up are steps to remove, not features to design.
- **What is still there tomorrow**, and what has changed without them?
- **Which two situations look alike and must end differently?** For example, ticks on Monday and
  Tuesday and ticks on Monday and Wednesday are both two, but only one is a streak.

What the owner has said, their data and the host ceiling stay fixed: an answer that goes against
a remark of theirs is wrong, not a question to ask them. Record the goal, the argument against it
and what was dropped to reach it, and after the review how far the build got. Only then name the
screens, how they connect and what dominates each.

## 2. What the goal left out: objects × actions

List every **object** people see or use, including marks and warnings. What would they expect
to do with it? Look beyond screenshots to related screens and help. Keep applicable columns and
add what the domain needs (play, share, retry). For **Open / explain**, start at the mark.
Where can someone find what it means, when it appears or why the operation failed?

| Object | Create / add | Open / explain | Rename / edit | Delete / remove | Move / sort | Find / filter | Select / let go | Undo | By mouse | By keyboard |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |

- `yes` — with where it lives **on screen**. A shortcut or modifier-click may be an extra
  route, never the only one. By keyboard means reachable by focus and a key that is shown
  somewhere, or through the system's own keyboard access where the platform's guidance leaves
  controls to it. An undo the operating system provides (the system trash) is
  `no — <where it can be recovered>` unless the screen offers the way back.
- `no — <reason>` — a known constraint, or an explicit scope decision.
- `open — <question>` — support unknown. In Open Questions name what would settle it, the answer
  you work with meanwhile and what changes under the other.

**Read every `yes` against the goal.** One that makes the user attach, switch or look elsewhere
for what the goal needs in front of them is a gap, however complete the row looks.

For each main action, ask what changes with the actor, permission, device or entry point; with
one object, a group or a mix; with the object's state, including hidden, finished or not yet in
effect; with a setting, limit or plan; and when it affects someone else or removes related data.
Record the variants that change what the user can do. Then check:

- **Destructive actions** say what is lost and either confirm or offer undo.
- **Siblings**: actions the owner's related apps have for the same kind of object.
- **References**: what is common to all of them is expected here too.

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

Before anything is built, ask at each step whether the user knows what they are trying to do, can
find the control that does it, can tell from the control that it will, and can tell afterwards that
it worked and what to do next.

Resolve each "no" in the design and log any choice you make for the owner under
**Decided for you**. Record why any apparent path is unreachable or out of scope.

## 4. States

For each screen, name what it shows when it is empty for the first time, empty after a filter,
loading, partly loaded, failed, full of long or numerous content, and mid-action (saving,
importing). Give the words it shows and the way out.

Open the owner's largest real material once now, read-only, and write down its numbers: how many
items, the longest name, how long it takes. From here on use a copy of it, or content of that size,
in candidates, in the build's fixtures and in the review.

## 5. Component baselines

For every kind of component the surface uses, open its official topic (`guidelines.md`), then apply
`component-baselines.md`: the things nobody requests and everybody notices missing.

## 6. Decided for you

Collect every choice made without the owner into one list, ten lines at most, most
consequential first:

```text
Decided for you
- Recent list keeps 200 items, oldest dropped. (no limit was stated)
- Removing a bookmark has one-step undo instead of a confirmation.
```

Place the list as Reporting in `../SKILL.md` says. When the owner is away, do not treat the choices
as settled and do not hold the work for answers: decide, list, continue. Ask first only when a choice
would change what the app is for, lose data, or be expensive to reverse.
