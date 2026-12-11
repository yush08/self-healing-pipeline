# Incident: `orders` delivery for 2026-11-08: AUTO-HEALED

- **Healer:** rules  
- **Confidence:** 0.95  

## What broke

- `DISTRIBUTION_SHIFT` on `amount`: median of 'amount' is 105.70x its baseline

## Root cause

median of 'amount' moved 105.7x; 10^2 explains it to within 6% -> unit change, scale by 0.01

## Patch applied

```yaml
ops:
- op: scale
  column: amount
  arg: '0.01'
```

Verified before applying: contract passes with zero errors, row count preserved, volume and distribution inside their baselines.

## Investigation trace

1. median of 'amount' moved 105.7x; 10^2 explains it to within 6% -> unit change, scale by 0.01
