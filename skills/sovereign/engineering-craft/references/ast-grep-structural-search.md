# Structural AST Search & Refactoring with `ast-grep`

Textual `grep` matches substring characters blindly, failing on multi-line expressions, variations in indentation, or distinct syntax sharing similar words. `ast-grep` (`sg`) navigates the Abstract Syntax Tree (AST), locating language constructs with syntactic precision while drastically reducing token usage.

## 1. Core Principles for Autonomous Agents

1. **AST First, Read Second:** Before dumping an entire file into context to locate a function or hook, query `ast-grep run -p '<pattern>' -l <lang>` to obtain exact line ranges and AST nodes.
2. **Meta-Variables:**
   - `$NAME`: Matches any single AST node (variable, expression, identifier).
   - `$$$ARGS`: Matches zero or more AST nodes (argument lists, parameter lists, statement blocks).
3. **Language Flag (`-l`):** Always specify `-l ts`, `-l tsx`, `-l js`, `-l py`, `-l rs`, or `-l go` when running across heterogeneous trees.

## 2. Essential Search Patterns

### Finding Function Signatures & Async Handlers
```bash
# Locate async functions across the workspace
ast-grep run -p 'async function $NAME($$$PARAMS) { $$$BODY }' -l ts

# Detect async arrow functions without try/catch blocks
ast-grep run -p 'async ($$$PARAMS) => { $$$BODY }' -l ts
```

### Finding Unsafe Calls & Security Smells
```bash
# Unsafe dynamic command execution or evaluation
ast-grep run -p 'eval($$$EXPR)' -l js
ast-grep run -p 'child_process.exec($$$ARGS)' -l ts

# SQL or query injection vectors via string interpolation
ast-grep run -p '$DB.query(`$SQL`)' -l ts
```

### React Hooks & State Seams
```bash
# Find all useEffect calls to verify dependency arrays
ast-grep run -p 'useEffect(() => { $$$BODY }, [$$$DEPS])' -l tsx

# Identify non-memoized callbacks or inline function props
ast-grep run -p '<$TAG $PROP={() => $$$INLINE} />' -l tsx
```

## 3. Structural Refactoring (`--rewrite`)

Unlike regular expressions, `--rewrite` (`-r`) preserves code semantics, indentation, and comments:

```bash
# Safely replace deprecated logger or console calls
ast-grep run -p 'console.log($$$ARGS)' -r 'logger.debug($$$ARGS)' -l ts --rewrite

# Refactor legacy callback patterns to modern idioms
ast-grep run -p 'fs.readFile($PATH, (err, $DATA) => { $$$BODY })' \
  -r 'const $DATA = await fs.promises.readFile($PATH); $$$BODY' -l js --rewrite
```

## 4. Agent Execution Guidelines

- **Token Economy:** Prefer `ast-grep run --json` or standard line output to locate exact targets. Read only the targeted file slices via line ranges.
- **Dry-Run Refactoring:** Always execute `ast-grep run -p ... -r ...` without `--rewrite` first to verify the match set before applying mutations.
- **Clean Code Verification:** After applying structural rewrites, run the project's linter and unit tests to ensure syntax and formatting conformity.
