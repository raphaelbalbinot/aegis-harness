# Property-Based Testing & Mutation Hardening Guide

High test coverage often conceals fragile test suites. Example-based tests confirm that specific happy paths work, but easily miss domain edge cases. This guide details how to formalize domain invariants using Property-Based Testing (PBT) and eradicate surviving mutants detected by differential mutation analysis (`aegis-diff-mutator.mjs`).

## 1. Property-Based Testing (PBT) for Domain Invariants

PBT generates hundreds of pseudo-random inputs to discover boundary failures and automatically shrinks failing cases to the minimal reproducible input.

### When to Apply PBT
Apply PBT on critical domain logic, serialization engines, state machines, math routines, and parsers:
- **Round-Trip Serialization:** `decode(encode(model)) === model` (e.g. JSON, protocol buffers, custom serializers).
- **Idempotency:** Applying an operation once yields the same state as applying it multiple times: `f(f(x)) === f(x)` (e.g. state reconcilers, sanitizers, formatting).
- **Mathematical Invariants / Conservation:** Balances, counters, and transactions must preserve net sums: `sum(debits) === sum(credits)`.
- **Commutativity / Associativity:** Order of associative operations does not alter end results.

### Example: Invariant Property with `fast-check` (JS/TS)
```typescript
import fc from 'fast-check';
import { serializePayload, deserializePayload } from './payload-codec.js';

test('round-trip invariant: deserialization recovers original payload', () => {
  fc.assert(
    fc.property(fc.record({ id: fc.uuid(), count: fc.integer({ min: 0 }) }), (payload) => {
      const recovered = deserializePayload(serializePayload(payload));
      expect(recovered).toEqual(payload);
    }),
    { numRuns: 200 }
  );
});
```

### Example: State Invariant with `Hypothesis` (Python)
```python
from hypothesis import given, strategies as st
from domain.pricing import calculate_discount

@given(price=st.floats(min_value=0.01, max_value=1e6), rate=st.floats(min_value=0.0, max_value=1.0))
def test_discount_invariant(price, rate):
    discounted = calculate_discount(price, rate)
    assert 0 <= discounted <= price
```

## 2. Eliminating Surviving Mutants (`aegis-diff-mutator.mjs`)

When `aegis-diff-mutator.mjs` mutates operators (e.g., `<` into `<=`, `+` into `-`, inverted booleans, off-by-one indices) and tests still pass, a **surviving mutant** indicates a gap in test assertions.

### The Extermination Protocol
1. **Analyze the Mutation:** Inspect `<gitDir>/aegis-mutation-report.json` or the test gate output. Identify the exact line, mutated token, and operator change.
2. **Formulate the Boundary Case:** Ask: *What specific input value behaves differently under this mutation?*
   - Boundary equality (`<` vs `<=`) -> test the exact threshold value.
   - Nullish coalescing (`??` vs `||`) -> test falsy non-null values (`0`, `""`, `false`).
   - Short-circuit inversion (`&&` vs `||`) -> test mixed truthy/falsy operand pairs.
   - Dropped statements or return mutations -> assert side-effects and distinct return properties.
3. **Write Real Edge Tests:** Add unit tests that assert the expected outcome for that specific boundary condition.

### Strict Prohibition: Anti-Test Tampering
- **NEVER** weaken test assertions or remove existing assertions to bypass mutation gates.
- **NEVER** add `.skip`, `.only`, or `todo` flags to evade surviving mutants.
- Every mutant must be eliminated exclusively by adding authentic, discerning assertions to the test suite.

## 3. Aegis Mutation Gate Expectations

- **Threshold:** Differential mutation requires a score of `>= 80%` on touched lines of critical and domain files.
- **Zero Escapes on Security Logic:** Any surviving mutant in security, auth, crypto, or permission paths constitutes an immediate hard failure regardless of overall score.
- **Dossier Signaling:** Mutant survivors in the `80%–99%` range are routed to the 2nd Goldfish dossier for architectural and edge-risk visibility.
