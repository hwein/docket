// What the pane and the band draw. Nothing here reads a file or calls the engine: the hooks module hands in the
// state, the words and the actions.

import type { Color, Elements } from 'claude-code'

import type { Concept, Overview, Run, Spec } from './data'
import type { Words } from './strings'

// `Svg` is the graphical surfaces' alone: the terminal draws the name as text.
export type Kit = Pick<Elements['desktop'], 'Box' | 'Text' | 'Button' | 'Input' | 'Select' | 'Markdown'> &
  Partial<Pick<Elements['desktop'], 'Svg'>>

export type Tab = 'register' | 'log' | 'config'
export type Detail = 'spec' | 'docket' | 'log'
/** What an open concept shows: the project's own document `source` names, or docket's concept file. */
export type ConceptDetail = 'content' | 'file'
/** A column of the finished table that orders it. */
export type SortKey = 'closed' | 'title' | 'concept'

export type PaneState = {
  data: Overview | undefined
  error: string
  loadedAt: string
  tab: Tab
  openSpec: string
  detail: Detail
  /** The concept shown, '' for none; a spec open beside it is shown first. */
  openConcept: string
  conceptDetail: ConceptDetail
  /** The spec the open concept was reached from, which its back button returns to; '' for the register. */
  conceptFrom: string
  isSuperseding: boolean
  supersedeBy: string
  isOnlyOpen: boolean
  notice: string
  /** The logo's SVG document, '' until it is read or where it cannot be. */
  logo: string
  /** Whether the surface drawing now draws vectors: every one but the terminal. */
  hasVectors: boolean
  /** Ready specs ticked in the register, to run together as one series. */
  picked: string[]
  /** What the titles of the finished table are searched for, '' for every finished spec. */
  search: string
  /** The column the finished table is ordered by, and whether its largest value leads. */
  sortBy: SortKey
  isSortDescending: boolean
}

export type Actions = {
  refresh: () => void
  setTab: (tab: Tab) => void
  openSpec: (id: string) => void
  openDocket: (id: string) => void
  openConcept: (id: string) => void
  back: () => void
  setDetail: (detail: Detail) => void
  setConceptDetail: (detail: ConceptDetail) => void
  toggleOnlyOpen: () => void
  togglePick: (id: string) => void
  clearPicks: () => void
  setSearch: (text: string) => void
  clearSearch: () => void
  sortBy: (key: SortKey) => void
  implement: (target: string, label: string) => void
  implementInSession: (target: string, label: string) => void
  precheck: (target: string, label: string) => void
  supersedeOpen: () => void
  supersedePick: (id: string) => void
  supersedeCancel: () => void
  supersedeConfirm: (spec: Spec, by: string) => void
  stop: (run: Run) => void
}

export type BandActions = { init: () => void; hide: () => void }

export const STATES = ['draft', 'ready', 'in-progress', 'done', 'superseded'] as const
const FINISHED = ['done', 'superseded']
const GLYPH: Record<string, string> = {
  draft: '○',
  ready: '●',
  'in-progress': '◐',
  done: '✔',
  superseded: '⊘',
}
const COLOR: Record<string, Color> = {
  draft: 'warning',
  ready: 'suggestion',
  'in-progress': 'claude',
  done: 'success',
  superseded: 'inactive',
}
const LOG_ROWS = 100
// A row names at most this many predecessors: sixteen of them pushed the title out of its row (2026-12-21).
const WAITS_SHOWN = 6
// The button beside a concept's heading that opens the concept.
const OPEN_GLYPH = '›'
const LEAD_HEADING = /^\s*#\s[^\n]*\n+/
// A blank as wide as a digit and one as wide as a full stop: the positions line up in a face that is not
// monospaced too, and a finished spec's blank is as wide as a position.
const DIGIT_BLANK = '\u2007'
const STOP_BLANK = '\u2008'
// The tick's slot in a row, in cells: wide enough for the glyph, and the same with and without one.
const PICK_WIDTH = 3
// The finished table draws at most this many rows, and the search reaches the others: the desktop app drops a tree
// of 2,000 nodes or more (Claude 5.11492.5.0, ion-dist.asar: `e.nodes<2e3`), and a row is up to 22 of them.
const TABLE_ROWS = 60
// The table's fixed columns, in cells: the state glyph, the concept's title, the closing day under its head, the
// docket's button.
const GLYPH_WIDTH = 2
const CONCEPT_WIDTH = 14
const DAY_WIDTH = 12
const DOCKET_WIDTH = 9

const stateText = (t: Words, state: string): string => `${GLYPH[state] ?? '·'} ${t.states[state] ?? state}`

const isOpen = (spec: Spec): boolean => !FINISHED.includes(spec.state)

/** When a finished spec was closed: the stamp of its LOG line, or the day it was written where the LOG has none. */
const closedAt = (spec: Spec): string => spec.closed || spec.created

/**
 * The day a finished spec was closed, as the person's own calendar counts it: the LOG stamps in UTC, and its day is
 * another one around midnight. '' where no line of the LOG closed the spec: the day it was written is not that day.
 */
const closedDay = (spec: Spec): string => {
  const at = new Date(spec.closed)

  if (spec.closed === '' || Number.isNaN(at.getTime())) {
    return ''
  }

  const two = (part: number): string => String(part).padStart(2, '0')

  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`
}

/**
 * The finished specs whose title holds the search text, in the table's order: by the stamp they were closed at, by
 * title or by their concept's title. Specs of one value stand by id in both directions.
 */
const finishedRows = (
  specs: readonly Spec[],
  concepts: ReadonlyMap<string, string>,
  search: string,
  by: SortKey,
  isDescending: boolean,
): Spec[] => {
  const wanted = search.trim().toLowerCase()
  const value = (spec: Spec): string =>
    by === 'title'
      ? spec.title.toLowerCase()
      : by === 'concept'
        ? (concepts.get(spec.concept) ?? '').toLowerCase()
        : closedAt(spec)
  const sign = isDescending ? -1 : 1

  return specs
    .filter(spec => !isOpen(spec) && spec.title.toLowerCase().includes(wanted))
    .sort((a, b) => sign * value(a).localeCompare(value(b)) || a.id.localeCompare(b.id))
}

const byOrder = (a: Spec, b: Spec): number =>
  a.order - b.order || a.created.localeCompare(b.created) || a.id.localeCompare(b.id)

/**
 * The number of every open spec that stands in a dependency: it waits for an open spec, or an open spec waits for
 * it. A predecessor has the smaller number; the count runs over the whole project, since a dependency crosses
 * concepts. A spec nothing ties has no number: where the specs say no order, the pane states none.
 */
export const ranks = (data: Overview): Map<string, number> => {
  const open = (data.specs ?? []).filter(isOpen)
  const ids = new Set(open.map(spec => spec.id))
  const tied = new Set<string>()

  for (const spec of open) {
    for (const before of spec.waits_for.filter(id => ids.has(id))) {
      tied.add(spec.id)
      tied.add(before)
    }
  }

  return new Map(
    open
      .filter(spec => tied.has(spec.id))
      .sort(byOrder)
      .map((spec, index): [string, number] => [spec.id, index + 1]),
  )
}

/**
 * An open spec's number as its row shows it, right-aligned to the largest one; a blank of that width for a spec
 * without one, and nothing while no spec has a number.
 */
const positionText = (rank: ReadonlyMap<string, number>, spec: Spec): string => {
  const width = String(rank.size).length
  const position = rank.get(spec.id)

  if (rank.size === 0) {
    return ''
  }

  return position === undefined
    ? `${DIGIT_BLANK.repeat(width)}${STOP_BLANK}`
    : `${String(position).padStart(width, DIGIT_BLANK)}.`
}

const titleOf = (data: Overview, id: string): string => data.specs?.find(spec => spec.id === id)?.title ?? id

const progress = (t: Words, run: Run): string => {
  const points = run.points
    ? t.runPoints(run.points.done, run.points.done + run.points.deviating + run.points.open)
    : t.preparing

  return run.n > 1 ? `${t.runOf(run.i, run.n)} · ${points}` : points
}

/**
 * What holds a spec or stands out about it, as the row's dim note. A predecessor is named by its position in the
 * list, which the row in front of it shows: its title six times over made the rows unreadable (2026-11-10). One
 * without a position is named by its title. The last ones lead, since they are what holds the spec longest, and “…”
 * stands for those past WAITS_SHOWN; the open spec names them all.
 */
const marks = (t: Words, data: Overview, spec: Spec, rank: ReadonlyMap<string, number>): string => {
  const found: string[] = []

  if (spec.waits_for.length > 0) {
    const before = [...spec.waits_for]
      .sort((a, b) => (rank.get(b) ?? 0) - (rank.get(a) ?? 0))
      .map(id => (rank.has(id) ? `#${rank.get(id)}` : titleOf(data, id)))
    const more = before.length > WAITS_SHOWN ? ' …' : ''

    found.push(`${t.waitsFor} ${before.slice(0, WAITS_SHOWN).join(', ')}${more}`)
  }

  if (isOpen(spec) && spec.preconditions?.met === false) {
    found.push(t.waitsPrecondition)
  }

  if (spec.decisions > 0) {
    found.push(t.decisions(spec.decisions))
  }

  if (spec.result && spec.result.kind !== 'delivered') {
    found.push(t.results[spec.result.kind] ?? spec.result.kind)
  }

  if (spec.state === 'done' && spec.points && spec.points.deviating > 0) {
    found.push(`~${spec.points.deviating}`)
  }

  return found.join(' · ')
}

/**
 * A spec that can go into a run now: ready, not running anywhere, and not held (its last precondition check says
 * not met, or it comes after such a spec).
 */
export const canRun = (spec: Spec): boolean => spec.state === 'ready' && !spec.running && !spec.held

/** A spec whose preconditions can be checked now: it names some, and is neither at work nor finished. */
const canPrecheck = (spec: Spec): boolean =>
  (spec.state === 'ready' || spec.state === 'draft') && !spec.running && (spec.preconditions?.lines ?? 0) > 0

const preconditionText = (t: Words, spec: Spec): string => {
  const check = spec.preconditions

  return check.met === null
    ? t.preconditionsUnchecked(check.lines)
    : check.met
      ? t.preconditionsMet(check.checked)
      : t.preconditionsUnmet(check.checked, check.detail)
}

/** The ticked specs that can still run, in implementation order: the order a series of them runs in. */
export const pickedSpecs = (data: Overview, picked: readonly string[]): Spec[] =>
  (data.specs ?? []).filter(spec => picked.includes(spec.id) && canRun(spec)).sort((a, b) => a.order - b.order)

/** The first ticked spec whose predecessor is neither done nor ticked: docket would start no run for that series. */
const pickGap = (data: Overview, specs: readonly Spec[]): { spec: Spec; before: string } | undefined => {
  const ids = new Set(specs.map(spec => spec.id))

  for (const spec of specs) {
    const before = spec.waits_for.find(id => !ids.has(id))

    if (before !== undefined) {
      return { spec, before: titleOf(data, before) }
    }
  }

  return undefined
}

const specRow = (
  kit: Kit,
  t: Words,
  data: Overview,
  spec: Spec,
  rank: ReadonlyMap<string, number>,
  s: PaneState,
  act: Actions,
) => {
  const { Box, Button, Text } = kit
  const note = marks(t, data, spec, rank)
  const position = positionText(rank, spec)
  // The state is its glyph and color alone: the counters above the list name each one, and the word in every row
  // stood between the position and the title.
  const parts = [
    <Text color={COLOR[spec.state] ?? 'text'}>{`${GLYPH[spec.state] ?? '·'} `}</Text>,
    <Text weight={spec.state === 'in-progress' ? 'semibold' : 'regular'}>{spec.title}</Text>,
  ]

  if (position) {
    parts.unshift(
      <Text dimColor tabular>
        {`${position} `}
      </Text>,
    )
  }

  if (spec.running) {
    parts.push(<Text color="claude">{' ▶'}</Text>)
  }

  // Three columns: the tick in a slot of one width whether a row has one or not, so every position starts at the
  // same place; the row itself, which takes the room; the note at the right edge.
  return (
    <Box flexDirection="row" gap="sm" alignItems="center">
      <Box width={PICK_WIDTH} flexShrink={0}>
        {canRun(spec) && (
          <Button
            key={`pick-${spec.id}`}
            plain
            label={s.picked.includes(spec.id) ? '☑' : '☐'}
            onPress={() => act.togglePick(spec.id)}
          />
        )}
      </Box>
      <Box flexGrow={1} flexShrink={1} minWidth={0} overflow="hidden">
        <Button key={`spec-${spec.id}`} plain onPress={() => act.openSpec(spec.id)}>
          {parts}
        </Button>
      </Box>
      {note !== '' && (
        <Box flexShrink={0}>
          <Text dimColor size="caption">
            {note}
          </Text>
        </Box>
      )}
    </Box>
  )
}

/**
 * A finished spec's row in the table. The state glyph is a text of its own beside the title's Button: the desktop
 * app draws a Button as its label in one color and drops what its children say about theirs (Claude 5.11492.5.0,
 * ion-dist.asar), which left the tick of a done spec grey inside the row's Button.
 */
const finishedRow = (
  kit: Kit,
  t: Words,
  data: Overview,
  spec: Spec,
  rank: ReadonlyMap<string, number>,
  concepts: ReadonlyMap<string, string>,
  act: Actions,
) => {
  const { Box, Button, Text } = kit
  const note = marks(t, data, spec, rank)
  const concept = concepts.get(spec.concept) ?? ''
  const day = closedDay(spec)
  const isSuperseded = spec.state === 'superseded'
  const parts = [<Text strikethrough={isSuperseded}>{spec.title}</Text>]

  // A run names the spec until its last line is written, a moment after the state says done.
  if (spec.running) {
    parts.push(<Text color="claude">{' ▶'}</Text>)
  }

  return (
    <Box flexDirection="row" gap="sm" alignItems="center">
      <Box width={GLYPH_WIDTH} flexShrink={0}>
        <Text color={COLOR[spec.state] ?? 'text'}>{GLYPH[spec.state] ?? '·'}</Text>
      </Box>
      <Box flexGrow={1} flexShrink={1} minWidth={0} overflow="hidden">
        {/* Dim where the line through the title is not drawn: the desktop app's Button. */}
        <Button key={`spec-${spec.id}`} plain dimColor={isSuperseded} onPress={() => act.openSpec(spec.id)}>
          {parts}
        </Button>
      </Box>
      {note !== '' && (
        <Box flexShrink={0}>
          <Text dimColor size="caption">
            {note}
          </Text>
        </Box>
      )}
      {/* The rows stood under their concept's heading before they stood in one table. */}
      {concepts.size > 0 && (
        <Box width={CONCEPT_WIDTH} flexShrink={0} overflow="hidden">
          {concept !== '' && (
            <Button key={`row-concept-${spec.id}`} plain dimColor onPress={() => act.openConcept(spec.concept)}>
              <Text dimColor wrap="truncate-end">
                {concept}
              </Text>
            </Button>
          )}
        </Box>
      )}
      <Box width={DAY_WIDTH} flexShrink={0}>
        {day !== '' && (
          <Text dimColor tabular>
            {day}
          </Text>
        )}
      </Box>
      <Box width={DOCKET_WIDTH} flexShrink={0}>
        {spec.state === 'done' && spec.docket !== '' && (
          <Button
            key={`docket-${spec.id}`}
            plain
            dimColor
            label={`[${t.docket}]`}
            onPress={() => act.openDocket(spec.id)}
          />
        )}
      </Box>
    </Box>
  )
}

/**
 * The finished specs of the whole project as one table: state, title, note, concept where the project has any, the
 * day closed, docket. A column's head orders by it and a second press turns the order round; the field searches the
 * titles on Enter.
 */
const finishedTable = (
  kit: Kit,
  t: Words,
  data: Overview,
  rank: ReadonlyMap<string, number>,
  s: PaneState,
  act: Actions,
) => {
  const { Box, Button, Input, Text } = kit
  const specs = data.specs ?? []
  const all = specs.filter(spec => !isOpen(spec)).length
  const concepts = new Map((data.concepts ?? []).map(concept => [concept.id, concept.title || concept.id]))
  const found = finishedRows(specs, concepts, s.search, s.sortBy, s.isSortDescending)
  const rows = found.slice(0, TABLE_ROWS)
  const columnHead = (key: SortKey, label: string) => (
    <Button
      key={`sort-${key}`}
      plain
      dimColor
      label={s.sortBy === key ? `${label} ${s.isSortDescending ? '▼' : '▲'}` : label}
      onPress={() => act.sortBy(key)}
    />
  )

  return (
    <Box flexDirection="column" gap="xs" marginTop="xs">
      <Box flexDirection="row" gap="sm" flexWrap="wrap" alignItems="center">
        <Text weight="semibold" size="heading">
          {t.finished(all)}
        </Text>
        {/* The search text stands here too: the terminal empties its field on Enter while the drawn value stays. */}
        {s.search !== '' && <Text dimColor>{t.matches(found.length, all, s.search)}</Text>}
      </Box>
      {/* On Enter, not on every key: the desktop app puts typed text back after a redraw only while the drawn
          value stays the same, so a value that follows the typing would write over the keys typed since. */}
      <Box flexDirection="row" gap="sm" flexWrap="wrap" alignItems="center">
        <Input
          key="finished-search"
          label={t.search}
          value={s.search}
          submitLabel={t.searchSubmit}
          onSubmit={act.setSearch}
        />
        {s.search !== '' && <Button key="finished-clear" label={t.clearSearch} onPress={act.clearSearch} />}
      </Box>
      <Box flexDirection="row" gap="sm" alignItems="center">
        <Box width={GLYPH_WIDTH} flexShrink={0} />
        <Box flexGrow={1} flexShrink={1} minWidth={0}>
          {columnHead('title', t.columnTitle)}
        </Box>
        {concepts.size > 0 && (
          <Box width={CONCEPT_WIDTH} flexShrink={0}>
            {columnHead('concept', t.concept)}
          </Box>
        )}
        <Box width={DAY_WIDTH} flexShrink={0}>
          {columnHead('closed', t.columnClosed)}
        </Box>
        <Box width={DOCKET_WIDTH} flexShrink={0} />
      </Box>
      {rows.map(spec => finishedRow(kit, t, data, spec, rank, concepts, act))}
      {found.length === 0 && <Text dimColor>{t.noMatch}</Text>}
      {found.length > rows.length && (
        <Text dimColor size="caption">
          {t.tableCut(rows.length, found.length)}
        </Text>
      )}
    </Box>
  )
}

/** What is ticked, and the buttons that run it as one series: here or in a session of its own. */
const pickBar = (kit: Kit, t: Words, data: Overview, s: PaneState, act: Actions) => {
  const { Box, Button, Text } = kit
  const specs = pickedSpecs(data, s.picked)

  if (specs.length === 0) {
    return (data.specs ?? []).some(canRun) ? (
      <Text dimColor size="caption">
        {t.pickHint}
      </Text>
    ) : (
      false
    )
  }

  const gap = pickGap(data, specs)
  const target = specs.map(spec => spec.id).join(', ')
  const titles = specs.map(spec => spec.title).join(', ')

  return (
    <Box flexDirection="column" gap="xs" borderStyle="round" borderColor="suggestion" paddingX="sm">
      <Text>{t.picked(specs.length, titles)}</Text>
      {gap !== undefined && <Text color="warning">{t.picksBlocked(gap.spec.title, gap.before)}</Text>}
      <Box flexDirection="row" gap="sm" flexWrap="wrap">
        {gap === undefined && (
          <Button
            key="picked-implement"
            variant="primary"
            label={t.implementPicked(specs.length)}
            onPress={() => act.implement(target, titles)}
          />
        )}
        {gap === undefined && (
          <Button
            key="picked-session"
            label={t.pickedInSession(specs.length)}
            onPress={() => act.implementInSession(target, titles)}
          />
        )}
        <Button key="picked-clear" label={t.clearPicks} onPress={act.clearPicks} />
      </Box>
    </Box>
  )
}

const group = (
  kit: Kit,
  t: Words,
  data: Overview,
  concept: Concept | undefined,
  specs: readonly Spec[],
  rank: ReadonlyMap<string, number>,
  hasHeading: boolean,
  s: PaneState,
  act: Actions,
) => {
  const { Box, Button, Text } = kit
  // The open specs, a predecessor before what waits for it; the finished ones stand in the table below the groups.
  const openRows = specs.filter(isOpen).sort(byOrder)
  const finished = specs.length - openRows.length
  // What a run of the concept takes: docket leaves a held spec out.
  const ready = specs.filter(spec => spec.state === 'ready' && !spec.held).length
  const meta = [
    concept ? (t.conceptStates[concept.state] ?? concept.state) : '',
    `${openRows.length} ${t.open.toLowerCase()}`,
    finished > 0 ? t.finishedCount(finished) : '',
    concept && concept.decisions > 0 ? t.decisions(concept.decisions) : '',
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <Box flexDirection="column" gap="xs">
      {hasHeading && (
        <Box flexDirection="row" gap="sm" flexWrap="wrap" alignItems="center">
          {/* The button beside the heading, not around it: the desktop app draws a Button as its label alone, in
              its own font, and the heading's size and weight would be gone (Claude 6.6395, ion-dist.asar). One
              glyph is a control by itself, and a label in words crowded the heading (2026-11-18). */}
          <Box flexDirection="row" gap="xs" alignItems="center">
            <Text weight="semibold" size="heading">
              {concept ? concept.title || concept.id : t.noConcept}
            </Text>
            {concept && (
              <Button
                key={`concept-${concept.id}`}
                plain
                dimColor
                label={OPEN_GLYPH}
                onPress={() => act.openConcept(concept.id)}
              />
            )}
          </Box>
          <Text dimColor>{meta}</Text>
        </Box>
      )}
      {concept !== undefined && ready > 0 && (
        <Box flexDirection="row" gap="sm" flexWrap="wrap">
          <Button
            key={`all-${concept.id}`}
            variant="primary"
            label={t.implementAll(ready)}
            onPress={() => act.implement(concept.id, concept.title || concept.id)}
          />
          <Button
            key={`all-session-${concept.id}`}
            label={t.allInSession(ready)}
            onPress={() => act.implementInSession(concept.id, concept.title || concept.id)}
          />
        </Box>
      )}
      {specs.length === 0 && <Text dimColor>{t.noSpecsInConcept}</Text>}
      {openRows.map(spec => specRow(kit, t, data, spec, rank, s, act))}
    </Box>
  )
}

const registerView = (kit: Kit, t: Words, data: Overview, s: PaneState, act: Actions) => {
  const { Box, Button, Text } = kit
  const specs = data.specs ?? []
  const concepts = data.concepts ?? []
  const known = new Set(concepts.map(concept => concept.id))
  const loose = specs.filter(spec => !known.has(spec.concept))
  const finished = specs.filter(spec => !isOpen(spec)).length
  const hasFinished = finished > 0
  const rank = ranks(data)
  const bar = pickBar(kit, t, data, s, act)
  const unregistered = data.unregistered ?? []

  // The filter first, then the two lines that explain the rows, as one block with air above and below: a button
  // between two captions read as one cramped lump.
  return (
    <Box flexDirection="column" gap="sm" marginTop="xs">
      {hasFinished && (
        <Box flexDirection="row">
          <Button key="only-open" label={s.isOnlyOpen ? t.showAll : t.onlyOpen} onPress={act.toggleOnlyOpen} />
        </Box>
      )}
      {(rank.size > 0 || bar !== false) && (
        <Box flexDirection="column" gap="xs">
          {rank.size > 0 && (
            <Text dimColor size="caption">
              {t.orderHint}
            </Text>
          )}
          {bar}
        </Box>
      )}
      {specs.length === 0 && concepts.length === 0 && <Text dimColor>{t.noSpecs}</Text>}
      {concepts.map(concept =>
        group(
          kit,
          t,
          data,
          concept,
          specs.filter(spec => spec.concept === concept.id),
          rank,
          true,
          s,
          act,
        ),
      )}
      {/* A group without a concept has no heading of its own to keep: without an open spec it has nothing to show. */}
      {loose.some(isOpen) && group(kit, t, data, undefined, loose, rank, concepts.length > 0, s, act)}
      {hasFinished &&
        (s.isOnlyOpen ? (
          <Text dimColor>{t.hiddenDone(finished)}</Text>
        ) : (
          finishedTable(kit, t, data, rank, s, act)
        ))}
      {/* Documents in the project's concept folders that no concept links: /docket:concept takes them in. */}
      {unregistered.length > 0 && (
        <Text dimColor size="caption">
          {t.unregistered(unregistered.length)}
        </Text>
      )}
    </Box>
  )
}

const cell = (text: string): string => text.replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ')

/** LOG lines as a markdown table, newest first: `<time>  <doc>  <event>  session=<id>  <note>`. */
export const logTable = (t: Words, data: Overview, lines: readonly string[]): string => {
  const rows = [...lines]
    .reverse()
    .slice(0, LOG_ROWS)
    .map(line => {
      const [time = '', doc = '', event = '', ...rest] = line.trim().split(/\s+/)
      const note = rest.filter(part => !part.startsWith('session=')).join(' ')
      const when = time.replace(/^\d{4}-(\d\d-\d\d)T(\d\d:\d\d).*$/, '$1 $2')

      return `| ${cell(when)} | ${cell(doc === '-' ? '' : titleOf(data, doc))} | ${cell(event)} | ${cell(note)} |`
    })

  return rows.length === 0
    ? t.noLog
    : [`| ${t.logHead.join(' | ')} |`, '|---|---|---|---|', ...rows].join('\n')
}

const fact = (kit: Kit, label: string, value: string, color?: Color) => {
  const { Box, Text } = kit

  return (
    <Box flexDirection="row" gap="sm" flexWrap="wrap">
      <Text dimColor>{label}</Text>
      <Text color={color ?? 'text'}>{value}</Text>
    </Box>
  )
}

const supersedeForm = (kit: Kit, t: Words, data: Overview, spec: Spec, s: PaneState, act: Actions) => {
  const { Box, Button, Select, Text } = kit
  // A spec that names this one in `follows:` reworks it: those come first.
  const others = (data.specs ?? []).filter(other => other.id !== spec.id && other.state !== 'superseded')
  const options = [
    ...others.filter(other => other.follows.includes(spec.id)),
    ...others.filter(other => !other.follows.includes(spec.id)),
  ].map(other => ({ value: other.id, label: `${other.title} (${t.states[other.state] ?? other.state})` }))
  const first = options[0]

  if (first === undefined) {
    return (
      <Box flexDirection="row" gap="sm" flexWrap="wrap" alignItems="center">
        <Text dimColor>{t.noSuccessor}</Text>
        <Button key="supersede-cancel" label={t.cancel} onPress={act.supersedeCancel} />
      </Box>
    )
  }

  const by = options.some(option => option.value === s.supersedeBy) ? s.supersedeBy : first.value

  return (
    <Box flexDirection="column" gap="xs" borderStyle="round" borderColor="warning" paddingX="sm">
      <Select key="supersede-by" label={t.replacedBy} options={options} value={by} onSelect={act.supersedePick} />
      <Box flexDirection="row" gap="sm" flexWrap="wrap">
        <Button
          key="supersede-confirm"
          variant="primary"
          label={t.confirm}
          onPress={() => act.supersedeConfirm(spec, by)}
        />
        <Button key="supersede-cancel" label={t.cancel} onPress={act.supersedeCancel} />
      </Box>
    </Box>
  )
}

const specView = (
  kit: Kit,
  t: Words,
  data: Overview,
  spec: Spec,
  s: PaneState,
  act: Actions,
  content: string | undefined,
) => {
  const { Box, Button, Markdown, Text } = kit
  const concept = (data.concepts ?? []).find(found => found.id === spec.concept)
  const isRunnable = canRun(spec)
  const canSupersede = spec.state !== 'superseded' && spec.state !== 'in-progress'
  const tab = (detail: Detail, label: string) => (
    <Button
      key={`detail-${detail}`}
      variant={s.detail === detail ? 'primary' : 'secondary'}
      label={label}
      onPress={() => act.setDetail(detail)}
    />
  )
  const body =
    s.detail === 'log'
      ? logTable(
          t,
          data,
          (data.log ?? []).filter(line => line.split(/\s+/)[1] === spec.id),
        )
      : s.detail === 'docket' && !spec.docket
        ? t.noDocket
        : (content ?? t.unreadable)

  // The card above already carries the title: the file's own first heading would say it twice.
  const shown = s.detail === 'log' ? body : body.replace(LEAD_HEADING, '')

  return (
    <Box flexDirection="column" gap="sm">
      <Box flexDirection="row">
        <Button key="back" plain dimColor label={t.back} onPress={act.back} />
      </Box>
      <Box
        flexDirection="column"
        gap="xs"
        borderStyle="round"
        borderColor="inactive"
        paddingX="md"
        paddingY="sm"
      >
      <Text size="title" weight="semibold" strikethrough={spec.state === 'superseded'}>
        {spec.title}
      </Text>
      <Box flexDirection="row" gap="md" flexWrap="wrap">
        <Text color={COLOR[spec.state] ?? 'text'} weight="semibold">
          {stateText(t, spec.state)}
        </Text>
        <Text dimColor>{spec.id}</Text>
        {spec.created !== '' && <Text dimColor>{`${t.created} ${spec.created}`}</Text>}
      </Box>
      {concept !== undefined && (
        <Box flexDirection="row" gap="sm" flexWrap="wrap">
          <Text dimColor>{t.concept}</Text>
          <Button
            key={`spec-concept-${concept.id}`}
            plain
            label={concept.title || concept.id}
            onPress={() => act.openConcept(concept.id)}
          />
        </Box>
      )}
      {spec.follows.length > 0 &&
        fact(kit, t.follows, spec.follows.map(id => titleOf(data, id)).join(', '))}
      {spec.waits_for.length > 0 &&
        fact(kit, t.waitsFor, spec.waits_for.map(id => titleOf(data, id)).join(', '), 'warning')}
      {spec.decisions > 0 && fact(kit, t.decisionsLabel, String(spec.decisions), 'warning')}
      {isOpen(spec) &&
        spec.preconditions !== undefined &&
        (spec.preconditions.lines > 0 || spec.preconditions.met !== null) &&
        fact(
          kit,
          t.preconditions,
          preconditionText(t, spec),
          spec.preconditions.met === false ? 'warning' : spec.preconditions.met ? 'success' : undefined,
        )}
      {spec.points !== null &&
        fact(kit, t.pointsLabel, t.points(spec.points.done, spec.points.deviating, spec.points.open))}
      {spec.result !== null &&
        fact(
          kit,
          t.result,
          `${t.results[spec.result.kind] ?? spec.result.kind}${spec.result.text ? ` – ${spec.result.text}` : ''}`,
          spec.result.kind === 'delivered' ? 'success' : 'warning',
        )}
      {spec.superseded_by !== '' && fact(kit, t.supersededBy, titleOf(data, spec.superseded_by))}
      {spec.running !== '' &&
        fact(
          kit,
          '▶',
          data.runs?.some(run => run.mine && run.spec === spec.id)
            ? t.runningHere
            : t.runningIn(spec.running.slice(0, 8)),
          'claude',
        )}
      {(isRunnable || canPrecheck(spec)) && !s.isSuperseding && (
        <Box flexDirection="row" gap="sm" flexWrap="wrap" marginTop="xs">
          {isRunnable && (
            <Button
              key="implement"
              variant="primary"
              label={t.implement}
              onPress={() => act.implement(spec.id, spec.title)}
            />
          )}
          {isRunnable && (
            <Button
              key="implement-session"
              label={t.inSession}
              onPress={() => act.implementInSession(spec.id, spec.title)}
            />
          )}
          {canPrecheck(spec) && (
            <Button key="precheck" label={t.precheck} onPress={() => act.precheck(spec.id, spec.title)} />
          )}
        </Box>
      )}
      </Box>
      {s.isSuperseding && canSupersede && supersedeForm(kit, t, data, spec, s, act)}
      <Box flexDirection="row" gap="sm" flexWrap="wrap" alignItems="center" justifyContent="space-between">
        <Box flexDirection="row" gap="xs">
          {tab('spec', t.spec)}
          {tab('docket', t.docket)}
          {tab('log', t.log)}
        </Box>
        {canSupersede && !s.isSuperseding && (
          <Button key="supersede" plain dimColor label={t.markSuperseded} onPress={act.supersedeOpen} />
        )}
      </Box>
      <Markdown text={shown.trim() === '' ? t.unreadable : shown} />
    </Box>
  )
}

/**
 * One concept: its state and what was derived from it, the runs of its ready specs, and its text. With `source` set
 * the project's own document holds the content and docket's file the decisions and the specs derived: both have a
 * tab, the content first.
 */
const conceptView = (
  kit: Kit,
  t: Words,
  data: Overview,
  concept: Concept,
  s: PaneState,
  act: Actions,
  content: string | undefined,
) => {
  const { Box, Button, Markdown, Text } = kit
  const specs = (data.specs ?? []).filter(spec => spec.concept === concept.id)
  const open = specs.filter(isOpen).length
  const ready = specs.filter(spec => spec.state === 'ready' && !spec.held).length
  const title = concept.title || concept.id
  const from = s.conceptFrom ? data.specs?.find(spec => spec.id === s.conceptFrom) : undefined
  const hasSource = Boolean(concept.source_path)
  const tab = (detail: ConceptDetail, label: string) => (
    <Button
      key={`concept-detail-${detail}`}
      variant={s.conceptDetail === detail ? 'primary' : 'secondary'}
      label={label}
      onPress={() => act.setConceptDetail(detail)}
    />
  )
  // The card above already carries the title: the file's own first heading would say it twice.
  const shown = (content ?? t.unreadable).replace(LEAD_HEADING, '')

  return (
    <Box flexDirection="column" gap="sm">
      <Box flexDirection="row">
        <Button key="back" plain dimColor label={from ? t.backTo(from.title) : t.back} onPress={act.back} />
      </Box>
      <Box
        flexDirection="column"
        gap="xs"
        borderStyle="round"
        borderColor="inactive"
        paddingX="md"
        paddingY="sm"
      >
        <Text size="title" weight="semibold" strikethrough={concept.state === 'superseded'}>
          {title}
        </Text>
        <Box flexDirection="row" gap="md" flexWrap="wrap">
          <Text weight="semibold">{t.conceptStates[concept.state] ?? concept.state}</Text>
          <Text dimColor>{concept.id}</Text>
        </Box>
        {fact(
          kit,
          t.specsLabel,
          [`${open} ${t.open.toLowerCase()}`, specs.length > open ? t.finishedCount(specs.length - open) : '']
            .filter(Boolean)
            .join(' · '),
        )}
        {concept.decisions > 0 && fact(kit, t.decisionsLabel, String(concept.decisions), 'warning')}
        {ready > 0 && (
          <Box flexDirection="row" gap="sm" flexWrap="wrap" marginTop="xs">
            <Button
              key={`all-${concept.id}`}
              variant="primary"
              label={t.implementAll(ready)}
              onPress={() => act.implement(concept.id, title)}
            />
            <Button
              key={`all-session-${concept.id}`}
              label={t.allInSession(ready)}
              onPress={() => act.implementInSession(concept.id, title)}
            />
          </Box>
        )}
      </Box>
      {hasSource && (
        <Box flexDirection="row" gap="xs">
          {tab('content', t.conceptContent)}
          {tab('file', t.conceptFile)}
        </Box>
      )}
      <Markdown text={shown.trim() === '' ? t.unreadable : shown} />
    </Box>
  )
}

const runBanner = (kit: Kit, t: Words, run: Run, act: Actions) => {
  const { Box, Button, Text } = kit

  return (
    <Box
      flexDirection="row"
      gap="sm"
      flexWrap="wrap"
      alignItems="center"
      borderStyle="round"
      borderColor="claude"
      paddingX="sm"
    >
      <Text color="claude" weight="semibold">{`▶ ${t.run}`}</Text>
      <Text weight="semibold">{run.title}</Text>
      <Text dimColor>
        {run.mine ? progress(t, run) : `${progress(t, run)} · ${t.otherSession(run.session.slice(0, 8))}`}
      </Text>
      {run.stop_requested ? (
        <Text color="warning">{t.stopRequested}</Text>
      ) : (
        <Button key={`stop-${run.session}`} label={run.mine ? t.stop : t.stopAfter} onPress={() => act.stop(run)} />
      )}
    </Box>
  )
}

const LOGO_HEIGHT = 30
// The logo file is 203.1 by 52.
const LOGO_WIDTH = Math.round((LOGO_HEIGHT * 203.1) / 52)

/** The pane's head: the logo where the surface draws vectors, the name in title size elsewhere. */
const head = (kit: Kit, s: PaneState, t: Words) => {
  const { Box, Svg, Text } = kit

  return (
    <Box flexDirection="row" alignItems="center" marginRight="sm">
      {Svg !== undefined && s.hasVectors && s.logo !== '' ? (
        <Svg source={s.logo} alt={t.title} width={LOGO_WIDTH} height={LOGO_HEIGHT} />
      ) : (
        <Text size="title" weight="bold">
          {t.title}
        </Text>
      )}
    </Box>
  )
}

/** The pane: tabs and counters on top, then the register, one spec, the LOG or DOCKET.md. */
export const drawPane = (kit: Kit, s: PaneState, t: Words, act: Actions, content: string | undefined) => {
  const { Box, Button, Markdown, Text } = kit
  const data = s.data

  if (data === undefined || !data.initialized) {
    return (
      <Box flexDirection="column" gap="xs">
        {head(kit, s, t)}
        <Text color={s.error ? 'error' : 'text'} dimColor={!s.error}>
          {s.error || (data === undefined ? t.loading : t.bandText)}
        </Text>
        <Box flexDirection="row">
          <Button key="refresh" label={`↻ ${t.refresh}`} onPress={act.refresh} />
        </Box>
      </Box>
    )
  }

  const counts = data.counts ?? {}
  const spec = s.openSpec ? data.specs?.find(found => found.id === s.openSpec) : undefined
  const concept =
    spec === undefined && s.openConcept ? data.concepts?.find(found => found.id === s.openConcept) : undefined
  const isList = spec === undefined && concept === undefined
  const tab = (name: Tab, label: string) => (
    <Button
      key={`tab-${name}`}
      variant={s.tab === name && isList ? 'primary' : 'secondary'}
      label={label}
      onPress={() => act.setTab(name)}
    />
  )

  return (
    <Box flexDirection="column" gap="xs">
      <Box flexDirection="row" gap="sm" flexWrap="wrap" alignItems="center">
        {head(kit, s, t)}
        {tab('register', t.register)}
        {tab('log', t.log)}
        {tab('config', t.config)}
        <Button key="refresh" label={`↻ ${t.refresh}`} onPress={act.refresh} />
      </Box>
      {isList && (
        <Box flexDirection="row" gap="md" flexWrap="wrap">
          <Text weight="semibold">{`${t.open} ${counts.open ?? 0}`}</Text>
          {STATES.map(state => (
            <Text color={COLOR[state] ?? 'text'}>{`${stateText(t, state)} ${counts[state] ?? 0}`}</Text>
          ))}
        </Box>
      )}
      {(data.runs ?? []).map(run => runBanner(kit, t, run, act))}
      {s.error !== '' && <Text color="error">{s.error}</Text>}
      {s.notice !== '' && <Text color="suggestion">{s.notice}</Text>}
      {spec !== undefined && specView(kit, t, data, spec, s, act, content)}
      {concept !== undefined && conceptView(kit, t, data, concept, s, act, content)}
      {isList && s.tab === 'register' && registerView(kit, t, data, s, act)}
      {isList && s.tab === 'register' && data.dirty === true && (
        <Text dimColor size="caption">
          {t.dirty}
        </Text>
      )}
      {isList && s.tab === 'log' && (
        <Box flexDirection="column" gap="xs">
          <Text dimColor size="caption">
            {t.logNote}
          </Text>
          <Markdown text={logTable(t, data, data.log ?? [])} />
        </Box>
      )}
      {isList && s.tab === 'config' && <Markdown text={content ?? t.unreadable} />}
    </Box>
  )
}

/** The band of a project docket is not set up in: one line, the button that starts `/docket:init`, and a way out. */
export const drawBand = (kit: Pick<Kit, 'Box' | 'Text' | 'Button'>, t: Words, act: BandActions) => {
  const { Box, Button, Text } = kit

  return (
    <Box flexDirection="row" gap="sm" flexWrap="wrap" alignItems="center">
      <Text dimColor>{t.bandText}</Text>
      <Button key="docket-init" variant="primary" label={t.bandInit} onPress={act.init} />
      <Button key="docket-hide" label={t.bandHide} onPress={act.hide} />
    </Box>
  )
}
