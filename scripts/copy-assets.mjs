import { cp, mkdir } from "node:fs/promises";
import path from "node:path";

const assets = [
  {
    from: path.join("src", "renderer", "template.html"),
    to: path.join("dist", "renderer", "template.html")
  }
];

for (const asset of assets) {
  await mkdir(path.dirname(asset.to), { recursive: true });
  await cp(asset.from, asset.to);
}
