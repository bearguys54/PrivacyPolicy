export function parseLocalization(text) {
  if (text.startsWith("\uFEFF")) text = text.slice(1);
  const metadata = new Map();
  if (text.startsWith("<")) {
    const end = text.indexOf(">");
    if (end < 0) throw new Error("Localization metadata is missing its closing >.");

    for (const field of text.slice(1, end).split(",")) {
      const separator = field.indexOf(":");
      if (separator <= 0) throw new Error("Invalid localization metadata field.");
      const key = decodeURIComponent(field.slice(0, separator));
      if (metadata.has(key)) throw new Error("Duplicate localization metadata field: " + key);
      metadata.set(key, decodeURIComponent(field.slice(separator + 1)));
    }
    text = text.slice(end + 1);
  }
  return { metadata, rows: parseCsv(text) };
}

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  let closedQuote = false;

  for (let i = text.startsWith("\uFEFF") ? 1 : 0; i < text.length; i++) {
    const character = text[i];
    if (quoted) {
      if (character !== '"') field += character;
      else if (text[i + 1] === '"') {
        field += '"';
        i++;
      } else {
        quoted = false;
        closedQuote = true;
      }
    } else if (character === "," || character === "\r" || character === "\n") {
      if (character !== "," && !row.length && !field && !closedQuote) continue;
      row.push(field);
      field = "";
      closedQuote = false;
      if (character !== ",") {
        rows.push(row);
        row = [];
        if (character === "\r" && text[i + 1] === "\n") i++;
      }
    } else if (character === '"' && !field && !closedQuote) {
      quoted = true;
    } else {
      if (character === '"' || closedQuote) throw new Error("Invalid CSV quoting.");
      field += character;
    }
  }

  if (quoted) throw new Error("The CSV ends inside a quoted field.");
  if (row.length || field || closedQuote) rows.push([...row, field]);
  validate(rows);
  return rows;
}

function validate([header, ...rows]) {
  if (!header || header[0] !== "Key" || header.length < 2 ||
      header.some(column => !column.trim()) ||
      new Set(header.map(column => column.toLowerCase())).size !== header.length) {
    throw new Error("The CSV needs a Key column followed by unique locale columns.");
  }

  const keys = new Set();
  for (const row of rows) {
    if (row.length !== header.length) throw new Error("A row has the wrong number of columns.");
    if (!row[0].trim()) throw new Error("Every row needs a key.");
    if (keys.has(row[0])) throw new Error("Duplicate key: " + row[0]);
    keys.add(row[0]);
  }
}

export function writeCsv(rows) {
  validate(rows);
  const escape = value => /[,"\r\n]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value;
  return rows.map(row => row.map(escape).join(",")).join("\r\n") + "\r\n";
}

export function writeLocalization(rows, metadata, version, time = new Date().toISOString()) {
  if (!version.trim()) throw new Error("Enter a version before downloading.");
  const entries = [
    ["version", encodeURIComponent(version.trim())],
    ["time", time],
    ...Array.from(metadata, ([key, value]) => [encodeURIComponent(key), encodeURIComponent(value)])
      .filter(([key]) => key !== "version" && key !== "time")
  ];
  return "<" + entries.map(([key, value]) => key + ":" + value).join(",") + ">" + writeCsv(rows);
}

async function start() {
  const table = document.querySelector("#translations");
  const status = document.querySelector("#status");
  const add = document.querySelector("#add");
  const download = document.querySelector("#download");
  const version = document.querySelector("#version");
  let dirty = false;

  try {
    const response = await fetch(new URL("./localization.csv", import.meta.url), { cache: "no-cache" });
    if (!response.ok) throw new Error("Could not load CSV (HTTP " + response.status + ").");
    const { metadata, rows: [header, ...rows] } = parseLocalization(await response.text());
    version.value = metadata.get("version") ?? version.value;
    table.style.minWidth = `${header.length * 6.5 + 9.5}rem`;
    const headings = table.tHead.insertRow();
    for (const column of ["Order", ...header, "Actions"]) {
      const heading = document.createElement("th");
      heading.scope = "col";
      heading.textContent = column;
      if (column === "Order") heading.className = "row-controls";
      if (column === "Actions") heading.className = "row-actions";
      headings.append(heading);
    }
    const body = table.tBodies[0];
    const nativeSizing = CSS.supports("field-sizing", "content");
    let draggedRow;
    let dropRow;

    function fitField(field) {
      if (nativeSizing) return;
      field.style.height = "auto";
      const borders = field.offsetHeight - field.clientHeight;
      field.style.height = `${field.scrollHeight + borders}px`;
    }

    function clearDrop() {
      dropRow?.classList.remove("drop-before", "drop-after");
      dropRow = null;
    }

    function markDirty() {
      dirty = true;
      status.textContent = "Draft changed. Download the CSV to keep your edits.";
    }

    function addRow(values) {
      const row = body.insertRow();
      const controls = document.createElement("div");
      controls.className = "row-buttons";
      row.insertCell().append(controls);
      const handle = document.createElement("span");
      handle.className = "drag-handle";
      handle.textContent = "⠿";
      handle.title = "Drag to reorder";
      handle.setAttribute("aria-hidden", "true");
      handle.draggable = true;
      handle.addEventListener("dragstart", event => {
        draggedRow = row;
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", String(row.sectionRowIndex));
        event.dataTransfer.setDragImage(row, 12, 12);
        row.classList.add("dragging");
      });
      handle.addEventListener("dragend", () => {
        row.classList.remove("dragging");
        draggedRow = null;
        clearDrop();
      });
      controls.append(handle);

      for (const [symbol, direction] of [["↑", "up"], ["↓", "down"]]) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "row-button";
        button.textContent = symbol;
        button.setAttribute("aria-label", `Move row ${direction}`);
        button.addEventListener("click", () => {
          const neighbor = direction === "up" ? row.previousElementSibling : row.nextElementSibling;
          if (!neighbor) return;
          if (direction === "up") neighbor.before(row);
          else neighbor.after(row);
          button.focus();
          markDirty();
        });
        controls.append(button);
      }

      const fields = values.map((value, index) => {
        const field = document.createElement("textarea");
        field.value = value;
        field.rows = 1;
        field.setAttribute("aria-label", header[index] + " for " + (values[0] || "new key"));
        field.addEventListener("input", () => {
          fitField(field);
          markDirty();
        });
        row.insertCell().append(field);
        if (!table.hidden) fitField(field);
        return field;
      });
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "row-button";
      remove.textContent = "Remove";
      remove.setAttribute("aria-label", "Remove " + (values[0] || "new key"));
      remove.addEventListener("click", () => {
        row.remove();
        markDirty();
      });
      row.insertCell().append(remove);
      return fields[0];
    }

    body.addEventListener("dragover", event => {
      if (!draggedRow) return;
      const row = event.target.closest("tr");
      if (!row || row === draggedRow) {
        clearDrop();
        return;
      }
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      const bounds = row.getBoundingClientRect();
      clearDrop();
      dropRow = row;
      row.classList.add(event.clientY < bounds.top + bounds.height / 2 ? "drop-before" : "drop-after");
    });
    body.addEventListener("dragleave", event => {
      if (!body.contains(event.relatedTarget)) clearDrop();
    });
    body.addEventListener("drop", event => {
      if (!draggedRow || !dropRow) return;
      event.preventDefault();
      if (dropRow.classList.contains("drop-before")) dropRow.before(draggedRow);
      else dropRow.after(draggedRow);
      clearDrop();
      markDirty();
    });

    for (const row of rows) addRow(row);
    table.hidden = false;
    if (!nativeSizing) {
      const fitFields = () => body.querySelectorAll("textarea").forEach(fitField);
      fitFields();
      let width = table.clientWidth;
      new ResizeObserver(() => {
        if (width === table.clientWidth) return;
        width = table.clientWidth;
        fitFields();
      }).observe(table);
    }
    add.disabled = download.disabled = version.disabled = false;
    version.addEventListener("input", markDirty);
    status.textContent = rows.length + " translation " + (rows.length === 1 ? "key" : "keys") + " loaded.";
    add.addEventListener("click", () => {
      addRow(header.map(() => "")).focus();
      markDirty();
    });
    download.addEventListener("click", () => {
      try {
        const data = Array.from(body.rows, row => Array.from(row.querySelectorAll("textarea"), field => field.value));
        const csv = writeLocalization([header, ...data], metadata, version.value);
        const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = "localization.csv";
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        dirty = false;
        status.textContent = "CSV downloaded. Replace the file in GitHub to publish your edits.";
      } catch (error) {
        status.textContent = error.message;
      }
    });
    window.addEventListener("beforeunload", event => {
      if (dirty) event.preventDefault();
    });
  } catch (error) {
    status.textContent = error.message;
  }
}

if (typeof document !== "undefined") start();
