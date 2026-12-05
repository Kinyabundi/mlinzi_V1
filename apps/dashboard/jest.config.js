const base = require("../../jest.config.base.js");
module.exports = {
  ...base,
  rootDir: ".",
  roots: ["<rootDir>/lib"],
  transform: { "^.+\\.ts$": ["ts-jest", { tsconfig: "<rootDir>/tsconfig.jest.json" }] },
};
