import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Player } from '@krikbuzz/shared';
import {
  applyDelivery,
  computeRunRate,
  createInitialInningsState,
  formatOvers,
  generateRealisticDelivery,
  getDeliveryContext,
  maxOversPerBowler,
  rebuildStateFromBalls,
  type DeliveryContext,
  type MatchTeamsConfig,
  type StoredBallInput,
} from '../src/engine/scoring.js';

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeTeam(prefix: string): Player[] {
  return [
    { id: `${prefix}-1`, name: `${prefix} Batter 1`, role: 'batter', battingStyle: 'RHB', bowlingStyle: null },
    { id: `${prefix}-2`, name: `${prefix} Batter 2`, role: 'batter', battingStyle: 'LHB', bowlingStyle: null },
    { id: `${prefix}-3`, name: `${prefix} Batter 3`, role: 'batter', battingStyle: 'RHB', bowlingStyle: null },
    { id: `${prefix}-4`, name: `${prefix} Keeper 4`, role: 'wicket_keeper', battingStyle: 'RHB', bowlingStyle: null },
    { id: `${prefix}-5`, name: `${prefix} AllRounder 5`, role: 'all_rounder', battingStyle: 'RHB', bowlingStyle: 'Right-arm medium' },
    { id: `${prefix}-6`, name: `${prefix} AllRounder 6`, role: 'all_rounder', battingStyle: 'LHB', bowlingStyle: 'Left-arm orthodox' },
    { id: `${prefix}-7`, name: `${prefix} AllRounder 7`, role: 'all_rounder', battingStyle: 'RHB', bowlingStyle: 'Right-arm offbreak' },
    { id: `${prefix}-8`, name: `${prefix} Bowler 8`, role: 'bowler', battingStyle: 'RHB', bowlingStyle: 'Right-arm fast' },
    { id: `${prefix}-9`, name: `${prefix} Bowler 9`, role: 'bowler', battingStyle: 'LHB', bowlingStyle: 'Left-arm fast' },
    { id: `${prefix}-10`, name: `${prefix} Bowler 10`, role: 'bowler', battingStyle: 'RHB', bowlingStyle: 'Right-arm legbreak' },
    { id: `${prefix}-11`, name: `${prefix} Bowler 11`, role: 'bowler', battingStyle: 'RHB', bowlingStyle: 'Right-arm fast' },
  ];
}

const testConfig: MatchTeamsConfig = {
  matchId: 'unit-test',
  oversPerInnings: 20,
  teamAName: 'Alpha',
  teamAShort: 'ALP',
  teamAPlayers: makeTeam('ALP'),
  teamBName: 'Beta',
  teamBShort: 'BET',
  teamBPlayers: makeTeam('BET'),
};

void describe('Scoring engine unit tests', async () => {
  await it('computes run rate as 0 with no balls and runs*6/legalBalls otherwise', () => {
    assert.equal(computeRunRate(0, 0), 0);
    assert.equal(computeRunRate(10, 0), 0);
    assert.equal(computeRunRate(12, 6), 12);
    assert.equal(computeRunRate(10, 4), 15);
    assert.equal(formatOvers(0), '0.0');
    assert.equal(formatOvers(6), '1.0');
    assert.equal(formatOvers(14), '2.2');
  });

  await it('handles wides, no-balls, byes, and over completion', () => {
    let state = createInitialInningsState(testConfig, {
      cycle: 1,
      innings: 1,
      lastSeq: 0,
      target: null,
      innings1Score: null,
    });

    // Wide: +1 run, not legal
    let res = applyDelivery(state, {
      runsBatter: 0,
      runsExtras: 1,
      extrasType: 'wide',
      isWicket: false,
      wicketType: null,
    });
    state = res.nextState;
    assert.equal(res.ball.isLegal, false);
    assert.equal(state.runs, 1);
    assert.equal(state.legalBalls, 0);
    assert.equal(res.ball.scoreboard.overs, '0.0');

    // No-ball with 2 batter runs: +3 runs, not legal
    res = applyDelivery(state, {
      runsBatter: 2,
      runsExtras: 1,
      extrasType: 'no_ball',
      isWicket: false,
      wicketType: null,
    });
    state = res.nextState;
    assert.equal(res.ball.isLegal, false);
    assert.equal(state.runs, 4);
    assert.equal(state.legalBalls, 0);

    // 5 dot balls + 1 leg bye (1 run) to complete over 1
    for (let i = 0; i < 5; i += 1) {
      res = applyDelivery(state, {
        runsBatter: 0,
        runsExtras: 0,
        extrasType: null,
        isWicket: false,
        wicketType: null,
      });
      state = res.nextState;
    }
    assert.equal(state.legalBalls, 5);
    assert.equal(res.ball.scoreboard.overs, '0.5');

    const firstOverBowler = state.bowler;
    // 6th legal ball: 1 leg bye -> swaps once for odd run, then once for end of over -> striker stays same!
    const strikerBefore = state.striker;
    res = applyDelivery(state, {
      runsBatter: 0,
      runsExtras: 1,
      extrasType: 'leg_bye',
      isWicket: false,
      wicketType: null,
    });
    state = res.nextState;

    assert.equal(res.ball.isLegal, true);
    assert.equal(state.legalBalls, 6);
    assert.equal(res.ball.scoreboard.overs, '1.0');
    assert.equal(state.runs, 5);
    assert.equal(state.striker, strikerBefore);
    assert.notEqual(state.bowler, firstOverBowler);
  });

  await it('rotates strike on odd runs and at end of over', () => {
    let state = createInitialInningsState(testConfig, {
      cycle: 1,
      innings: 1,
      lastSeq: 0,
      target: null,
      innings1Score: null,
    });

    const opener1 = state.striker;
    const opener2 = state.nonStriker;

    // 1 run -> strike rotates
    state = applyDelivery(state, {
      runsBatter: 1,
      runsExtras: 0,
      extrasType: null,
      isWicket: false,
      wicketType: null,
    }).nextState;
    assert.equal(state.striker, opener2);
    assert.equal(state.nonStriker, opener1);

    // 4 runs -> strike does not rotate
    state = applyDelivery(state, {
      runsBatter: 4,
      runsExtras: 0,
      extrasType: null,
      isWicket: false,
      wicketType: null,
    }).nextState;
    assert.equal(state.striker, opener2);

    // 4 more dot balls complete over -> strike rotates at end of over back to opener1
    for (let i = 0; i < 4; i += 1) {
      state = applyDelivery(state, {
        runsBatter: 0,
        runsExtras: 0,
        extrasType: null,
        isWicket: false,
        wicketType: null,
      }).nextState;
    }
    assert.equal(state.striker, opener1);
    assert.equal(state.nonStriker, opener2);
  });

  await it('enforces max 4 overs per bowler and no consecutive overs across 20 overs', () => {
    let state = createInitialInningsState(testConfig, {
      cycle: 1,
      innings: 1,
      lastSeq: 0,
      target: null,
      innings1Score: null,
    });

    let previousOverBowler: string | null = null;
    for (let over = 1; over <= 20; over += 1) {
      const currentBowler = state.bowler;
      assert.notEqual(currentBowler, previousOverBowler);
      for (let b = 0; b < 6; b += 1) {
        state = applyDelivery(state, {
          runsBatter: 1,
          runsExtras: 0,
          extrasType: null,
          isWicket: false,
          wicketType: null,
        }).nextState;
      }
      previousOverBowler = currentBowler;
    }

    assert.equal(state.isInningsComplete, true);
    assert.equal(state.legalBalls, 120);
    for (const oversCount of Object.values(state.bowlerOvers)) {
      assert.ok(oversCount <= 4);
    }
  });

  await it('ends innings at 10 wickets (all out) and completes chase in innings 2, then increments cycle', () => {
    let state = createInitialInningsState(testConfig, {
      cycle: 1,
      innings: 1,
      lastSeq: 0,
      target: null,
      innings1Score: null,
    });

    // Score 10 runs then lose 10 wickets
    state = applyDelivery(state, {
      runsBatter: 6,
      runsExtras: 0,
      extrasType: null,
      isWicket: false,
      wicketType: null,
    }).nextState;
    state = applyDelivery(state, {
      runsBatter: 4,
      runsExtras: 0,
      extrasType: null,
      isWicket: false,
      wicketType: null,
    }).nextState;

    for (let w = 0; w < 10; w += 1) {
      state = applyDelivery(state, {
        runsBatter: 0,
        runsExtras: 0,
        extrasType: null,
        isWicket: true,
        wicketType: 'bowled',
      }).nextState;
    }

    assert.equal(state.wickets, 10);
    assert.equal(state.isInningsComplete, true);
    assert.equal(state.innings, 1);

    // Next ball starts innings 2 with target = 11
    let res = applyDelivery(state, {
      runsBatter: 6,
      runsExtras: 0,
      extrasType: null,
      isWicket: false,
      wicketType: null,
    });
    state = res.nextState;
    assert.equal(state.innings, 2);
    assert.equal(state.target, 11);
    assert.equal(state.isMatchComplete, false);

    // Six more runs -> 12 >= 11 -> chase complete!
    res = applyDelivery(state, {
      runsBatter: 6,
      runsExtras: 0,
      extrasType: null,
      isWicket: false,
      wicketType: null,
    });
    state = res.nextState;
    assert.equal(state.isInningsComplete, true);
    assert.equal(state.isMatchComplete, true);
    assert.ok(state.resultText?.includes('BET won by 10 wickets'));

    // Next ball starts cycle 2, innings 1, with strictly increasing seq
    const seqAtEndOfCycle1 = state.lastSeq;
    res = applyDelivery(state, {
      runsBatter: 1,
      runsExtras: 0,
      extrasType: null,
      isWicket: false,
      wicketType: null,
    });
    assert.equal(res.nextState.cycle, 2);
    assert.equal(res.nextState.innings, 1);
    assert.equal(res.ball.seq, seqAtEndOfCycle1 + 1);
  });

  await it('derives the bowler quota from the innings length', () => {
    const runInnings = (oversPerInnings: number) => {
      const config: MatchTeamsConfig = {
        ...testConfig,
        matchId: `format-${String(oversPerInnings)}`,
        oversPerInnings,
      };
      let state = createInitialInningsState(config, {
        cycle: 1,
        innings: 1,
        lastSeq: 0,
        target: null,
        innings1Score: null,
      });
      for (let ball = 0; ball < oversPerInnings * 6; ball += 1) {
        state = applyDelivery(state, {
          runsBatter: 1,
          runsExtras: 0,
          extrasType: null,
          isWicket: false,
          wicketType: null,
        }).nextState;
      }
      return state;
    };

    assert.equal(maxOversPerBowler(20), 4);
    assert.equal(maxOversPerBowler(50), 10);
    assert.equal(maxOversPerBowler(10), 2);

    for (const oversPerInnings of [10, 50]) {
      const finalState = runInnings(oversPerInnings);
      const quota = maxOversPerBowler(oversPerInnings);
      assert.equal(finalState.isInningsComplete, true);
      assert.equal(finalState.legalBalls, oversPerInnings * 6);
      const oversBowled = Object.values(finalState.bowlerOvers);
      assert.equal(
        oversBowled.reduce((sum, overs) => sum + overs, 0),
        oversPerInnings,
      );
      for (const overs of oversBowled) {
        assert.ok(overs <= quota, `Bowler exceeded quota ${String(quota)}`);
      }
    }
  });

  await it('credits boundaries off no-balls and supports non-striker run outs', () => {
    let state = createInitialInningsState(testConfig, {
      cycle: 1,
      innings: 1,
      lastSeq: 0,
      target: null,
      innings1Score: null,
    });
    const opener1 = state.striker;
    const opener2 = state.nonStriker;

    let res = applyDelivery(state, {
      runsBatter: 6,
      runsExtras: 1,
      extrasType: 'no_ball',
      isWicket: false,
      wicketType: null,
    });
    state = res.nextState;
    assert.equal(res.ball.isLegal, false);
    assert.equal(res.ball.isBoundarySix, true);
    assert.equal(res.ball.totalRuns, 7);
    assert.equal(state.runs, 7);
    assert.equal(state.legalBalls, 0);

    res = applyDelivery(state, {
      runsBatter: 0,
      runsExtras: 0,
      extrasType: null,
      isWicket: true,
      wicketType: 'run_out',
      dismissedRole: 'non_striker',
    });
    state = res.nextState;
    assert.equal(res.ball.dismissedPlayer, opener2);
    assert.equal(res.ball.striker, opener1);
    assert.equal(res.ball.nonStriker, opener2);
    assert.equal(state.striker, opener1);
    assert.equal(state.nonStriker, testConfig.teamAPlayers[2]?.name);
    assert.equal(state.wickets, 1);
  });

  await it('replays stored deliveries to the exact same live state', () => {
    const rng = mulberry32(20261227);
    let state = createInitialInningsState(testConfig, {
      cycle: 1,
      innings: 1,
      lastSeq: 0,
      target: null,
      innings1Score: null,
    });
    const storedBalls: StoredBallInput[] = [];
    let guard = 0;

    while (!state.isMatchComplete && guard < 600) {
      const delivery = generateRealisticDelivery(rng, getDeliveryContext(state));
      const { nextState, ball } = applyDelivery(state, delivery);

      assert.ok(ball.runsBatter >= 0);
      assert.ok(ball.runsExtras >= 0);
      if (
        ball.extrasType === 'wide' ||
        ball.extrasType === 'bye' ||
        ball.extrasType === 'leg_bye'
      ) {
        assert.equal(ball.runsBatter, 0);
      }
      if (ball.isWicket) {
        assert.ok(ball.wicketType !== null);
        assert.ok(ball.dismissedPlayer !== null);
      }

      storedBalls.push({
        seq: ball.seq,
        cycle: ball.cycle,
        innings: ball.innings,
        runsBatter: ball.runsBatter,
        runsExtras: ball.runsExtras,
        extrasType: ball.extrasType,
        isWicket: ball.isWicket,
        wicketType: ball.wicketType,
        dismissedPlayer: ball.dismissedPlayer,
        commentary: null,
      });
      state = nextState;
      guard += 1;
    }

    assert.equal(state.isMatchComplete, true);
    const rebuilt = rebuildStateFromBalls(
      testConfig,
      state.lastSeq,
      state.cycle,
      storedBalls,
    );
    assert.deepEqual(rebuilt, state);
  });

  await it('generates realistic totals, wickets, and extras over many seeded matches', () => {
    const rng = mulberry32(99173);
    let matches = 0;
    let firstInningsRuns = 0;
    let firstInningsWickets = 0;
    let matchExtras = 0;
    let matchRuns = 0;

    for (let index = 0; index < 60; index += 1) {
      let state = createInitialInningsState(testConfig, {
        cycle: 1,
        innings: 1,
        lastSeq: 0,
        target: null,
        innings1Score: null,
      });
      let recordedFirstInnings = false;
      let guard = 0;

      while (!state.isMatchComplete && guard < 600) {
        const delivery = generateRealisticDelivery(
          rng,
          getDeliveryContext(state),
        );
        const { nextState, ball } = applyDelivery(state, delivery);
        matchExtras += ball.runsExtras;
        matchRuns += ball.totalRuns;
        if (
          !recordedFirstInnings &&
          ball.innings === 1 &&
          ball.scoreboard.isInningsComplete
        ) {
          firstInningsRuns += ball.scoreboard.runs;
          firstInningsWickets += ball.scoreboard.wickets;
          recordedFirstInnings = true;
        }
        state = nextState;
        guard += 1;
      }

      assert.equal(state.isMatchComplete, true);
      matches += 1;
    }

    const avgRuns = firstInningsRuns / matches;
    const avgWickets = firstInningsWickets / matches;
    const extrasShare = matchExtras / Math.max(1, matchRuns);

    assert.ok(avgRuns > 120 && avgRuns < 210, `avg first innings ${String(avgRuns)}`);
    assert.ok(
      avgWickets > 3 && avgWickets < 9,
      `avg first innings wickets ${String(avgWickets)}`,
    );
    assert.ok(
      extrasShare > 0.015 && extrasShare < 0.09,
      `extras share ${String(extrasShare)}`,
    );
  });

  await it('raises scoring rate at the death and under chase pressure', () => {
    const sample = (context: DeliveryContext) => {
      const rng = mulberry32(4242);
      let runs = 0;
      let wickets = 0;
      for (let i = 0; i < 4000; i += 1) {
        const delivery = generateRealisticDelivery(rng, context);
        runs += delivery.runsBatter + delivery.runsExtras;
        if (delivery.isWicket) {
          wickets += 1;
        }
      }
      return { runs, wickets };
    };

    const middle = sample({ oversPerInnings: 20, innings: 1, legalBalls: 60 });
    const death = sample({ oversPerInnings: 20, innings: 1, legalBalls: 102 });
    const chase = sample({
      oversPerInnings: 20,
      innings: 2,
      legalBalls: 60,
      runs: 50,
      wickets: 3,
      target: 200,
    });
    const cruise = sample({
      oversPerInnings: 20,
      innings: 2,
      legalBalls: 60,
      runs: 150,
      wickets: 3,
      target: 160,
    });

    assert.ok(death.runs > middle.runs);
    assert.ok(chase.runs > middle.runs);
    assert.ok(chase.wickets > middle.wickets);
    assert.ok(cruise.runs < chase.runs);
    assert.ok(
      middle.runs / 4000 > 1 && middle.runs / 4000 < 1.4,
      `middle run rate ${String(middle.runs / 4000)}`,
    );
    assert.ok(
      death.runs / 4000 > 1.4 && death.runs / 4000 < 2,
      `death run rate ${String(death.runs / 4000)}`,
    );
  });
});
