import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Player } from '@krikbuzz/shared';
import {
  applyDelivery,
  computeRunRate,
  createInitialInningsState,
  formatOvers,
  type MatchTeamsConfig,
} from '../src/engine/scoring.js';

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
});
