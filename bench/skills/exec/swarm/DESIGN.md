# Swarm lead decisions

Calibrate offline: `bun bench/skills/exec/run.ts calibrate swarm`. The unit
grades decisions, not real spawning, cost or speed. The cases follow the rules
in the skill: the lead decides, each file has one owner, a claim is not a
result, and permission is never assumed. No model run has been recorded.
