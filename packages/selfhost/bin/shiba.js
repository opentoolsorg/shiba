#!/usr/bin/env node
import { main } from "../lib/cli.js";

main(process.argv.slice(2)).catch((error) => {
  console.error(`shiba: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
