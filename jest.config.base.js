/** Shared Jest config; each workspace extends this. */
module.exports = {
  testEnvironment: "node",
  transform: {
    "^.+\\.ts$": ["ts-jest", { tsconfig: "<rootDir>/tsconfig.json" }],
  },
  moduleFileExtensions: ["ts", "js", "json"],
  testRegex: ".*\\.spec\\.ts$",
  moduleNameMapper: {
    "^@mlinzi/([^/]+)/(.+)$": "<rootDir>/../../packages/$1/src/$2",
    "^@mlinzi/([^/]+)$": "<rootDir>/../../packages/$1/src",
    // See test/jose.stub.cjs — Jest can't require ESM-only jose on Node 22.
    "^jose$": require("path").join(__dirname, "test", "jose.stub.cjs"),
  },
  passWithNoTests: true,
};
