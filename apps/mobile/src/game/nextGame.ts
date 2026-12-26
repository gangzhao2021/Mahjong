import type { AiLevel, GameOptions, TableSnapshot } from '@mahjong/protocol';

type FinishedTable = Pick<TableSnapshot, 'stake' | 'handsPerGame'> & {
  view: Pick<TableSnapshot['view'], 'ruleSet'>;
};

/** Rebuild the table from the confirmed game, even after a restart or a rejected start. */
export function nextGameOptions({ stake, handsPerGame, view }: FinishedTable, last: GameOptions, practiceAiLevel: AiLevel | null): GameOptions {
  if (stake.kind === 'private') {
    const level = stake.aiLevel === undefined && last.private ? last.aiLevel : stake.aiLevel;
    const { huanSanZhang, maxFan, selfDrawBonus, callTransfer, xueliu, enabledPatterns } = view.ruleSet;
    const { menQing, zhongZhang, ...patterns } = enabledPatterns;
    return {
      private: {
        baseScore: stake.baseScore,
        handsPerGame,
        rules: {
          ...patterns, huanSanZhang: huanSanZhang.enabled, maxFan, selfDrawBonus, callTransfer, xueliu,
          menQingZhongZhang: !!menQing && !!zhongZhang,
        },
      },
      ...(stake.baseScore === 0 && level ? { aiLevel: level } : {}),
    };
  }
  if (stake.kind !== 'public' || !stake.tableId) return last;
  return stake.multiplier === 0 && practiceAiLevel ? { tableId: stake.tableId, aiLevel: practiceAiLevel } : { tableId: stake.tableId };
}
