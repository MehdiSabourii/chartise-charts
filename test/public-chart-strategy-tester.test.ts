import { describe, expect, it } from 'vitest';
import { strategyCsv } from '../apps/public-chart/strategyTester';

describe('public strategy export', () => {
  it('exports engine ledger without inventing closed results and escapes CSV formula cells', () => {
    const csv = strategyCsv([{id:'=HYPERLINK("bad")',side:'long',qty:1,entry:{id:'buy',time:1000,price:1.2},open:true}]);
    expect(csv).toContain(`"'=HYPERLINK(""bad"")"`);
    expect(csv).toContain('"open","",""');
  });
});
