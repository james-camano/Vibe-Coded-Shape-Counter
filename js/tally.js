// js/tally.js
//
// DOM rendering for the single Cells/Combos/Total tally table described in
// ui.md's "Live stats" sections. This is still DOM-touching (builds real
// <tr>/<td> elements and mutates a passed-in <tbody>), so unlike grid.js
// this extraction does NOT gain unit-test coverage the way pure math does
// -- the win here is single-responsibility separation from sketch.js's
// interaction/canvas-rendering code, not testability. sketch.js still owns
// *when* this runs (once per recomputeAll, after both histograms are
// fresh); this module only owns *how* the table gets built from them.

const SHAPE_NAMES = {
  3: 'Triangle',
  4: 'Quad',
  5: 'Pentagon',
  6: 'Hexagon',
};

function shapeName(sides) {
  return SHAPE_NAMES[sides] || `${sides}-gon`;
}

// One row per side-count that appears in either histogram, each showing
// the cell count, combo count, and their sum -- the single merged tally
// the Cells/Combos panels used to show separately. `tallyBody` is the
// <tbody> element to render into (its previous contents are replaced).
export function renderTallyTable(tallyBody, cellHistogram, comboHistogram) {
  const sides = [...new Set([...Object.keys(cellHistogram), ...Object.keys(comboHistogram)])]
    .map(Number)
    .sort((a, b) => a - b);

  tallyBody.innerHTML = '';

  if (sides.length === 0) {
    const row = document.createElement('tr');
    row.className = 'tally-empty';
    const cell = document.createElement('td');
    cell.textContent = 'None yet';
    cell.colSpan = 4;
    row.appendChild(cell);
    tallyBody.appendChild(row);
    return;
  }

  for (const n of sides) {
    const cellCount = cellHistogram[n] || 0;
    const comboCount = comboHistogram[n] || 0;

    const row = document.createElement('tr');
    row.append(
      tallyCell(shapeName(n)),
      tallyCell(cellCount),
      tallyCell(comboCount),
      tallyCell(cellCount + comboCount, 'tally-total')
    );
    tallyBody.appendChild(row);
  }
}

function tallyCell(content, className) {
  const cell = document.createElement('td');
  cell.textContent = content;
  if (className) cell.className = className;
  return cell;
}
