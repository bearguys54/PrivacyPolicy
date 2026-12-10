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

async function start() {
  const table = document.querySelector("#translations");
  const status = document.querySelector("#status");
  const add = document.querySelector("#add");
  const download = document.querySelector("#download");
  let dirty = false;

  try {
    const response = await fetch(new URL("./default.csv", import.meta.url), { cache: "no-cache" });
    if (!response.ok) throw new Error("Could not load CSV (HTTP " + response.status + ").");
    const [header, ...rows] = parseCsv(await response.text());
    const headings = table.tHead.insertRow();
    for (const column of [...header, "Actions"]) {
      const heading = document.createElement("th");
      heading.scope = "col";
      heading.textContent = column;
      headings.append(heading);
    }
    const body = table.tBodies[0];

    function markDirty() {
      dirty = true;
      status.textContent = "Draft changed. Download the CSV to keep your edits.";
    }

    function addRow(values) {
      const row = body.insertRow();
      const fields = values.map((value, index) => {
        const field = document.createElement("textarea");
        field.value = value;
        field.rows = 2;
        field.setAttribute("aria-label", header[index] + " for " + (values[0] || "new key"));
        field.addEventListener("input", markDirty);
        row.insertCell().append(field);
        return field;
      });
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Remove";
      remove.setAttribute("aria-label", "Remove " + (values[0] || "new key"));
      remove.addEventListener("click", () => {
        row.remove();
        markDirty();
      });
      row.insertCell().append(remove);
      return fields[0];
    }

    for (const row of rows) addRow(row);
    table.hidden = false;
    add.disabled = download.disabled = false;
    status.textContent = rows.length + " translation " + (rows.length === 1 ? "key" : "keys") + " loaded.";
    add.addEventListener("click", () => {
      addRow(header.map(() => "")).focus();
      markDirty();
    });
    download.addEventListener("click", () => {
      try {
        const data = Array.from(body.rows, row => Array.from(row.querySelectorAll("textarea"), field => field.value));
        const csv = writeCsv([header, ...data]);
        const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = "default.csv";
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
