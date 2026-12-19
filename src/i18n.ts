// The page's languages. Words are written in English where they are used, and this gives them in the language a
// person reads the page in: English as they are, Spanish from the list below. The server draws the page in it
// from the first answer, and the page's script says everything else in it. The command line, the tools for
// agents and the README stay in English.

export type Lang = "en" | "es";

/** The cookie that keeps a person's choice in their browser. Without it, the page follows the browser's language. */
export const LANG_COOKIE = "pasta-lang";

/** Each English phrase the page says, in Spanish. `{0}` is a word put in where it is used. */
const ES: Record<string, string> = {
  // The bar and the pots
  Pot: "Cacerola",
  Pots: "Cacerolas",
  Pantry: "Despensa",
  Mine: "Mía",
  Everyone: "Todos",
  View: "Vista",
  "Switch pots": "Cambiar de cacerola",
  "Everyone's pot. Switch to yours": "La cacerola de todos. Cambiar a la tuya",
  "Your pot. Switch to Everyone": "Tu cacerola. Cambiar a Todos",
  "Shelve all": "Guardar todo",
  "Shelve all the pasta": "Guardar toda la pasta",
  Settings: "Ajustes",
  Connected: "Conectado",
  Connecting: "Conectando",
  Reconnecting: "Reconectando",
  "Reconnecting…": "Reconectando…",

  // The paste box
  "Add a file or photo": "Añadir un archivo o una foto",
  "Throw some pasta in the pot…": "Echa pasta en la cacerola…",
  "Paste or type": "Pega o escribe",
  "Paste from the clipboard": "Pegar del portapapeles",
  Add: "Añadir",
  "Search the pantry": "Buscar en la despensa",
  "Drop it in the pot": "Échalo en la cacerola",
  "Hold the box and choose Paste": "Mantén pulsada la caja y elige Pegar",
  "Press ⌘V or Ctrl+V": "Pulsa ⌘V o Ctrl+V",
  "Nothing on the clipboard to paste": "No hay nada en el portapapeles",
  "Could not read the clipboard: {0}": "No se pudo leer el portapapeles: {0}",
  "Not added: {0}": "No se añadió: {0}",

  // A thing on the list
  Text: "Texto",
  Link: "Enlace",
  Markdown: "Markdown",
  Code: "Código",
  Image: "Imagen",
  File: "Archivo",
  "Pasted image": "Imagen pegada",
  "Show as": "Mostrar como",
  Show: "Mostrar",
  Preview: "Vista previa",
  Raw: "Sin formato",
  "Full screen": "Pantalla completa",
  Copy: "Copiar",
  "Copy link": "Copiar enlace",
  "Copy {0}": "Copiar {0}",
  Download: "Descargar",
  Done: "Hecho",
  Share: "Compartir",
  "Make a link to this and copy it": "Crear un enlace y copiarlo",
  "Rename the link, or take it away": "Cambiar el nombre del enlace, o quitarlo",
  Shelve: "Guardar",
  Restore: "Sacar",
  "Show all": "Ver todo",
  "Al dente": "Al dente",
  "Link copied": "Enlace copiado",
  "Copied {0}": "Copiado {0}",
  "Not copied: {0}": "No se copió: {0}",
  "Not shared: {0}": "No se compartió: {0}",
  "Name this link": "Nombra este enlace",
  "Words joined by dashes. Leave it empty to take the link away.": "Palabras unidas por guiones. Déjalo vacío para quitar el enlace.",
  Save: "Guardar",
  Cancel: "Cancelar",
  "Renamed to {0}": "Ahora es {0}",
  "Link taken away": "Enlace quitado",
  "Moved to {0}": "Movido a {0}",
  "Not moved: {0}": "No se movió: {0}",
  "Move to {0}": "Mover a {0}",
  "Move to…": "Mover a…",
  "Move to pot": "Mover a la cacerola",
  "Toss this pasta for good?": "¿Tirar esta pasta para siempre?",
  "It cannot be brought back.": "No se podrá recuperar.",
  Toss: "Tirar",
  "Toss this pasta": "Tirar esta pasta",
  Delete: "Borrar",
  now: "ahora",
  "{0}m ago": "hace {0} min",
  "{0}h ago": "hace {0} h",

  // When there is nothing to show
  "Nothing in the pot": "La cacerola está vacía",
  "Tap the blue button to paste what is on your clipboard, or + to add a photo or file.":
    "Toca el botón azul para pegar lo que tengas en el portapapeles, o + para añadir una foto o un archivo.",
  "Press <kbd>⌘V</kbd> anywhere to paste text, an image or a file, or drop one on the page.":
    "Pulsa <kbd>⌘V</kbd> en cualquier sitio para pegar texto, una imagen o un archivo, o suéltalo en la página.",
  "No matches": "Nada",
  "No pasta in the pantry has those words.": "Ninguna pasta de la despensa tiene esas palabras.",
  "The pantry is empty": "La despensa está vacía",
  "Pasta you shelve from the pot is kept here.": "Lo que guardas de la cacerola se queda aquí.",
  "Fetching from the pantry…": "Trayendo de la despensa…",

  // Settings
  Appearance: "Apariencia",
  Theme: "Tema",
  Auto: "Auto",
  Light: "Claro",
  Dark: "Oscuro",
  "Auto follows this device. The choice is kept in this browser.": "Auto sigue a este dispositivo. La elección se guarda en este navegador.",
  Language: "Idioma",
  "Auto follows this browser's language. The choice is kept in this browser.":
    "Auto sigue el idioma de este navegador. La elección se guarda en este navegador.",
  About: "Acerca de",
  "The look": "El aspecto",
  "The service, the command line and the tools": "El servicio, la línea de órdenes y las herramientas",

  // What went wrong: the page's own words, and the server's
  Dismiss: "Cerrar",
  "Your session expired. Sign in again.": "Tu sesión ha caducado. Vuelve a iniciar sesión.",
  "You don't have permission to upload files or images to this pot.": "No tienes permiso para subir archivos o imágenes a esta cacerola.",
  "You don't have permission to add text to this pot.": "No tienes permiso para añadir texto a esta cacerola.",
  "You don't have permission to shelve items in this pot.": "No tienes permiso para archivar elementos de esta cacerola.",
  "You don't have permission to restore items in this pot.": "No tienes permiso para restaurar elementos en esta cacerola.",
  "You don't have permission to delete items in this pot.": "No tienes permiso para borrar elementos de esta cacerola.",
  "You don't have permission to move items from this pot.": "No tienes permiso para sacar elementos de esta cacerola.",
  "You don't have permission to move items to this pot.": "No tienes permiso para mover elementos a esta cacerola.",
  "You don't have permission to change how items are displayed in this pot.": "No tienes permiso para cambiar la presentación de los elementos de esta cacerola.",
  "You don't have permission to read this pot.": "No tienes permiso para leer esta cacerola.",
  "You don't have permission to share items from this pot.": "No tienes permiso para compartir elementos de esta cacerola.",
  "Your role doesn't allow this action in this pot.": "Tu rol no permite realizar esta acción en esta cacerola.",
  "Type or paste text to add it here.": "Escribe o pega texto para añadirlo aquí.",
  "Drop a file or photo here.": "Suelta aquí un archivo o una foto.",
  "You can only read items in this pot.": "Solo puedes leer los elementos de esta cacerola.",
  "failed ({0})": "falló ({0})",
  "that is too large": "es demasiado grande",
  "could not make a PNG": "no se pudo hacer un PNG",
  "this browser would not copy": "este navegador no deja copiar",
  "nothing was sent": "no se envió nada",
  "no such pasta": "esa pasta no existe",
  "the pot is empty": "la cacerola está vacía",
  "only pasta in the Everyone pot can have a link": "solo la pasta de la cacerola Todos puede tener enlace",
  "there is no Mine pot without a Tailscale login": "sin una cuenta de Tailscale no hay cacerola Mía",
  "something went wrong": "algo salió mal",
};

/** The server's sentences that carry a word of their own, and how each is said in Spanish. */
const ES_PATTERNS: [RegExp, string][] = [
  [/^there is no pot called “(.*)”$/, "no hay ninguna cacerola llamada “$1”"],
  [/^“(.*)” is taken by pasta itself$/, "“$1” lo usa pasta"],
  [/^“(.*)” is already the link of another pasta$/, "“$1” ya es el enlace de otra pasta"],
  [/^a link name is words and digits joined by dashes, at most (\d+) long$/, "el nombre de un enlace son palabras y números unidos por guiones, de $1 como mucho"],
];

/** An English phrase in `lang`, with `{0}`, `{1}`… filled in. A phrase with no Spanish is left in English. */
export function t(lang: Lang, phrase: string, ...words: (string | number)[]): string {
  const said = lang === "es" ? (ES[phrase] ?? phrase) : phrase;
  return said.replace(/\{(\d)\}/g, (_, i: string) => String(words[Number(i)] ?? ""));
}

/** What the server said went wrong, in `lang`. */
export function errorIn(lang: Lang, message: string): string {
  if (lang === "en") return message;
  if (ES[message]) return ES[message];
  for (const [pattern, said] of ES_PATTERNS) if (pattern.test(message)) return message.replace(pattern, said);
  return message;
}

/** Whether a phrase has its Spanish: for the test that keeps the list whole. */
export function hasSpanish(phrase: string): boolean {
  return Object.hasOwn(ES, phrase);
}

/** The language a person chose, from their cookies, or null when they have chosen none. */
export function chosenLang(cookies: string | null): Lang | null {
  const m = new RegExp(`(?:^|;\\s*)${LANG_COOKIE}=(en|es)(?:;|$)`).exec(cookies ?? "");
  return (m?.[1] as Lang | undefined) ?? null;
}

/** The page's language: the person's choice, else the first of the browser's languages pasta has, else English. */
export function langFor(cookies: string | null, acceptLanguage: string | null): Lang {
  const chosen = chosenLang(cookies);
  if (chosen) return chosen;
  const wanted = (acceptLanguage ?? "")
    .split(",")
    .map((part, i) => {
      const [tag = "", ...params] = part.trim().toLowerCase().split(";");
      const q = Number(params.find((p) => p.trim().startsWith("q="))?.trim().slice(2) ?? "1");
      return { tag: tag.split("-")[0]!, q: Number.isFinite(q) ? q : 0, i };
    })
    .filter((w) => w.tag && w.q > 0)
    .sort((a, b) => b.q - a.q || a.i - b.i);
  for (const w of wanted) if (w.tag === "en" || w.tag === "es") return w.tag;
  return "en";
}
