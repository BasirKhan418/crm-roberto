/** M06/B5: the committed image fixtures (tests/fixtures/images, made by make-fixtures.mjs there). */
import { readFileSync } from "fs";
import path from "path";

export const fixture = (name: "sample.jpg" | "sample-gps.jpg" | "sample.heic") => readFileSync(path.join(process.cwd(), "tests", "fixtures", "images", name));
