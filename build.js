import fs from "node:fs";
const read = (path) => fs.readFileSync(path, "utf8");
const font = (name, n) =>
  fs.readFileSync(
    "node_modules/@fontsource/" +
      name +
      "/files/" +
      name +
      "-latin-" +
      n +
      "-normal.woff2",
    "base64",
  );
const css = read("public/style.css")
  .replace("FREDOKA", font("fredoka", 700))
  .replace("NUNITO", font("nunito", 800));
const licenses = ["fredoka", "nunito"]
  .map((name) => read("node_modules/@fontsource/" + name + "/LICENSE"))
  .join("\n");
const html =
  read("public/index.html")
    .replace("/*STYLE*/", () => css)
    .replace(
      "/*SCRIPT*/",
      () =>
        read("node_modules/qrcode-generator/dist/qrcode.js") +
        read("public/app.js"),
    ) +
  "\n<!--" +
  licenses +
  "-->";
const photos = JSON.parse(read("photos.json"));
const assets = Object.fromEntries(
  photos.map(({ id }) => [
    id,
    fs.readFileSync("photos/" + id + ".jpg", "base64"),
  ]),
);
export const script = read("worker.js")
  .replace(
    /import .* from ['"]\.\/photos.js['"];?/,
    () =>
      "const photos=" +
      JSON.stringify(photos) +
      ",assets=" +
      JSON.stringify(assets) +
      ";",
  )
  .replace(/import .* from ['"]\.\/cards.js['"];?/, () =>
    read("cards.js").replaceAll("export const", "const"),
  )
  .replace(
    /import .* from ['"]\.\/page.js['"];?/,
    () => "const home=" + JSON.stringify(html) + ";",
  );
fs.mkdirSync("dist", { recursive: true });
fs.writeFileSync("dist/worker.mjs", script);
