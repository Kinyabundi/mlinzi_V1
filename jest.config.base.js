/** Shared Jest config; each workspace extends this. */
module.exports = {
  testEnvironment: "node",
  transform: {
    "^.+\\.ts$": ["ts-jest", { tsconfig: "<rootDir>/tsconfig.json" }],
  },
  moduleFileExtensions: ["ts", "js", "json"],
  testRegex: ".*\\.spec\\.ts$",
  moduleNameMapper: {
    "^@mlinzi/(.*)$": "<rootDir>/../../packages/$1/src",
  },
  passWithNoTests: true,
};
