const path = require('path')
const nextJest = require('next/jest')

const projectRoot = path.join(__dirname, '..')

const createJestConfig = nextJest({ dir: projectRoot })

module.exports = createJestConfig({
  rootDir: projectRoot,
  testEnvironment: 'node',
  moduleNameMapper: { '^@/(.*)$': '<rootDir>/$1' },
  collectCoverageFrom: ['app/**/*.{ts,tsx}', 'components/**/*.{ts,tsx}', 'lib/**/*.ts', '!**/*.d.ts'],
  testMatch: ['<rootDir>/tests/**/*.test.{ts,tsx}'],
  testPathIgnorePatterns: ['/node_modules/', '/.next/'],
  modulePathIgnorePatterns: ['<rootDir>/.next/'],
})
