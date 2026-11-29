import {test,expect,type Page} from '@playwright/test';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {writeFileSync} from 'node:fs';
import {resolveLocation, type CoverageIssue, type DifferenceV2, type SourceLocation, type CompareResultV2, type DocInput} from '../../packages/contracts/index';
const root='tests/fixtures/review-flow';
const author=JSON.parse(readFileSync(`${root}/author-input.json`,'utf8'));

type FixedReview = Pick<CompareResultV2, 'unresolved' | 'coverage'> & {repeat: DifferenceV2};
async function load(page:Page,options:{mode?:'budget'|'word_diff_budget';notices?:number;fixed?:boolean}={}) {
  await page.addInitScript(({mode,notices,fixed})=>{
    // Use the PDF worker's raw source records. The amount remains the
    // real comparison result. Supplemental UI records never enter WASM.
    const captured: [DocInput, DocInput] = [null!, null!];
    function fixedReview(): FixedReview {
      const docs = captured;
      const collect = (side: 'left' | 'right', pageIndex: number, text: string): SourceLocation => {
        const page = docs[side === 'left' ? 0 : 1].pages[pageIndex];
        const byId = new Map(page.chars.map(c => [c.id,c]));
        for (const line of page.lines) {
          const chars = line.charIds.map(id=>byId.get(id)!);
          if (chars.map(c=>c.text).join('') !== text) continue;
          const first = chars[0];
          const last = chars.at(-1)!;
          const sourceRanges = first.sourceRef && last.sourceRef && first.sourceRef.itemId === last.sourceRef.itemId
            ? [{itemId:first.sourceRef.itemId,itemText:text,
              scalarRange:[first.sourceRef.scalarRange[0],last.sourceRef.scalarRange[1]] as [number,number],
              utf16Range:[first.sourceRef.utf16Range[0],last.sourceRef.utf16Range[1]] as [number,number]}]
            : undefined;
          const location: SourceLocation = {side,pageIndex,unitId:`test-${line.id}`,text,
            rawRange:[first.rawRange[0],last.rawRange[1]],charIds:line.charIds,sourceRanges,
            geometryMethod:first.geometryMethod,direction:line.direction,precision:first.precision,
            quads:[...new Map(chars.map(c=>[c.precision === 'run' ? JSON.stringify(c.quad) : c.id,c.quad])).values()]};
          return location;
        }
        throw new Error(`Missing authored source ${side} page ${pageIndex + 1}: ${text}`);
      };
      const headings = 'SYNTHETIC REVIEW FLOW - NO REAL POLICY';
      const copies = 'REVIEW COPY - CHECK THE ORIGINAL SOURCES';
      const left = [0,1].map(p=>collect('left',p,copies));
      const right = [0,1,2].map(p=>collect('right',p,copies));
      const appendix = collect('left',1,'The remaining terms are unchanged.');
      const xs = appendix.quads.flatMap(q=>[q[0],q[2],q[4],q[6]]);
      const ys = appendix.quads.flatMap(q=>[q[1],q[3],q[5],q[7]]);
      const area: CoverageIssue = {side:'left',pageIndex:1,
        region:[Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)],
        reason:'unsupported_objects',evidence:appendix.text,
        message:'Controlled coverage observation for this source area.',defaultVisible:true};
      return {
        unresolved:[{reason:'ambiguous_match',message:'Two headings on each side are candidates. Individual correspondence is undetermined.',
          left:[0,1].map(p=>collect('left',p,headings)),right:[0,1].map(p=>collect('right',p,headings)),defaultVisible:true}],
        coverage:[area,{...area,reason:'unsupported_structure',layoutHint:'repeated_tabular_text',
          message:'Controlled table observation; local text comparison continued.'}],
        repeat:{id:'fixed-repeat-copy',kind:'Replaced',structurePath:null,left:[left[0]],right:[right[0]],
          oldText:copies,newText:copies,hasTextChange:false,textOps:[{kind:'equal',text:copies,left:[left[0]],right:[right[0]]}],
          facts:[],defaultVisible:true,correspondence:'unmatched',
          matchEvidence:{method:'occurrence-count-only',score:null,details:['Occurrence count only']},
          reviewReasons:['Individual correspondence is undetermined.'],
          repeat:{left:2,right:3,leftPages:2,rightPages:3},
          occurrences:right.map((source,i)=>({left:left[i]?[left[i]]:[],right:[source]}))},
      };
    }
    const Native=window.Worker;
    window.Worker=class extends Native {
      private readonly coreSurface: boolean;
      private cleanup = () => {};
      constructor(url:string|URL,opts?:WorkerOptions){
        super(url,opts);
        this.coreSurface = String(url).includes('core.worker');
        if (!this.coreSurface) return;
        this.addEventListener('message',e=>{
          if(e.data.type!=='result')return;
          const r=e.data.result,d=r.differences.find((d:any)=>d.oldText.includes('USD 1,000,000'));
          if(!d)throw new Error('Independent long-clause fixture not found');
          if(mode){
            r.unresolved.push({reason:mode,message:mode==='budget'?'These ranges have not been matched or compared.':'Full texts retained; word-level highlighting is coarse.',left:structuredClone(d.left),right:structuredClone(d.right),defaultVisible:true});
            if(mode==='budget')r.differences=r.differences.filter((x:any)=>x.id!==d.id);
            else d.textOps=[{kind:'delete',text:d.oldText,left:d.left,right:[]},{kind:'insert',text:d.newText,left:[],right:d.right}];
          }
          if(notices){
            // Presentation-only observations at real source locations. This
            // does not claim the PDF has these layout defects or features.
            const locs=d.left.flatMap((l:any,i:number)=>[l,d.right[i]].filter(Boolean));
            for(let i=0;i<notices;i++){
              const l=locs[i%locs.length],xs=l.quads.flatMap((q:number[])=>[q[0],q[2],q[4],q[6]]),ys=l.quads.flatMap((q:number[])=>[q[1],q[3],q[5],q[7]]);
              r.coverage.push({side:l.side,pageIndex:l.pageIndex,region:[Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)],reason:'unsupported_structure',layoutHint:'repeated_tabular_text',evidence:l.text,message:'Controlled repeated-text observation; local text comparison continued.',defaultVisible:true});
            }
          }
          if (fixed) {
            const supplement = fixedReview();
            r.unresolved = supplement.unresolved;
            r.coverage = supplement.coverage;
            r.differences = r.differences.filter((d: DifferenceV2) => !d.repeat).concat(supplement.repeat);
            (window as any).__reviewFlowSources = captured;
            r.stats.differenceCount = r.differences.length;
            r.stats.occurrenceCount = r.differences.length;
          }
          if(mode||notices||fixed)r.status='partial';
          (window as any).__reviewFlowOriginal=structuredClone(r);
        });
      }
      postMessage(message: any, transfer?: Transferable[] | StructuredSerializeOptions) {
        if (fixed && this.coreSurface && message.type === 'init' && message.port) {
          const source: MessagePort = message.port;
          const proxy = new MessageChannel();
          source.onmessage = ({data}) => {
            if (data.type === 'meta') captured[data.side as 0 | 1] = {...data.meta,pages:[]};
            if (data.type === 'page') captured[data.side as 0 | 1].pages.push(structuredClone(data.page));
            proxy.port2.postMessage(data);
          };
          proxy.port2.onmessage = ({data}) => source.postMessage(data);
          this.cleanup = () => { source.close(); proxy.port2.close(); };
          const list = Array.isArray(transfer) ? transfer : transfer?.transfer ?? [];
          super.postMessage({...message,port:proxy.port1},list.map(port=>port===source?proxy.port1:port));
        } else {
          super.postMessage(message,Array.isArray(transfer) ? {transfer} : transfer);
        }
      }
      terminate() {
        this.cleanup();
        super.terminate();
      }
    };
  },options);
  await page.goto('./');await expect(page.locator('main')).toHaveAttribute('data-engine-ready','true');
  for(const [side,label] of [['before','Baseline PDF'],['after','Revised PDF']]){
    const file=`${root}/${side}.pdf`;
    expect(createHash('sha256').update(readFileSync(file)).digest('hex')).toBe(author.files[side].sha256);
    await page.getByLabel(label,{exact:true}).setInputFiles(path.resolve(file));
  }
  await page.getByRole('button',{name:'Compare',exact:true}).click();
  await expect(page.locator('[data-status]')).toHaveAttribute('data-status',/partial|complete_for_scope/);
  for(const side of [0,1])await expect(page.locator('.document').nth(side).locator('[data-ready-page="0"] img')).toBeVisible();
}
async function exported(page:Page){const pending=page.waitForEvent('download');await page.getByRole('button',{name:'Export JSON',exact:true}).click();return JSON.parse(readFileSync((await(await pending).path())!,'utf8'));}
async function readingSpace(page:Page){
  // Explicit navigation reveals the viewer on the next animation frame.
  await expect.poll(async()=>page.locator('.page-scroll').evaluateAll(els=>{
    if(els.length!==2)return false;
    return els.every(el=>{
      const r=el.getBoundingClientRect();
      return Math.min(r.right,innerWidth)-Math.max(0,r.left)>200 &&
        Math.min(r.bottom,innerHeight)-Math.max(0,r.top)>250;
    });
  })).toBe(true);
  expect(await page.locator('.cards').evaluate(el=>el.clientHeight)).toBeGreaterThanOrEqual(150);
}

for(const mode of ['word_diff_budget','budget'] as const)test(`${mode} states its actual unfinished step and preserves the original result`,async({page})=>{
  await load(page,{mode});
  if(mode==='word_diff_budget'){
    const note=page.getByRole('region',{name:'Word-level comparison detail',exact:true});
    await note.locator('summary').first().click();
    await expect(note).toBeVisible();await expect(note).toContainText('Both full source texts are retained');
    await expect(page.getByRole('region',{name:'Comparison coverage',exact:true})).toHaveCount(0);
    await expect(page.locator('.coarse-detail')).toContainText('highlighting is coarse');
    const card=page.locator('.card').filter({hasText:'USD 1,000,000'});
    const original=await page.evaluate(()=>(window as any).__reviewFlowOriginal);
    const d=original.differences.find((d:any)=>d.oldText.includes('USD 1,000,000'));
    await expect(card.locator('.old p')).toHaveText(d.oldText);await expect(card.locator('.new p')).toHaveText(d.newText);
  }else{
    await expect(page.locator('.coverage-alerts > summary')).toContainText('Comparison unfinished');
    await expect(page.getByRole('region',{name:'Word-level comparison detail',exact:true})).toHaveCount(0);
    await expect(page.getByRole('status')).toContainText('unfinished comparison');
  }
  const r=await exported(page),original=await page.evaluate(()=>(window as any).__reviewFlowOriginal);
  expect(r.status).toBe('partial');expect(r.unresolved).toEqual(original.unresolved);
  expect(r.differences.map((d:any)=>({old:d.oldText,new:d.newText,ops:d.textOps.map((o:any)=>[o.kind,o.text])}))).toEqual(original.differences.map((d:any)=>({old:d.oldText,new:d.newText,ops:d.textOps.map((o:any)=>[o.kind,o.text])})));
});

test('long clauses highlight all edit groups, preserve complete context and locate both real PDF sources',async({page})=>{
  await load(page);
  const card=page.locator('.card').filter({hasText:'USD 1,000,000'});
  await expect(card.locator('.change-excerpt')).toHaveCount(2);
  await expect(card.locator('.old').first()).toContainText('shall not exceed USD 1,000,000');
  await expect(card.locator('.new').first()).toContainText('provided the written notice has been received');
  await expect(card.locator('.old mark').first()).toBeVisible();await expect(card.locator('.new mark').first()).toBeVisible();
  const original=await page.evaluate(()=>(window as any).__reviewFlowOriginal);
  const d=original.differences.find((d:any)=>d.oldText.includes('USD 1,000,000'));
  const shown=(await card.locator('.change-excerpt').allTextContents()).join('');
  expect(shown.length).toBeLessThan((d.oldText.length+d.newText.length)*0.7);
  await page.getByRole('button',{name:'Review changes',exact:true}).click();
  await card.locator('.change-excerpt').first().getByRole('button',{name:'View both sources',exact:true}).click();
  await page.screenshot({path:test.info().outputPath('compact-edits.png'),fullPage:true});
  await card.locator('.complete-text > summary').click();
  await expect(card.locator('.full-old p')).toHaveText(d.oldText);await expect(card.locator('.full-new p')).toHaveText(d.newText);
  for(const [i,key] of [[0,'amount'],[1,'days']] as const){
    await card.locator('.change-excerpt').nth(i).getByRole('button',{name:'View both sources',exact:true}).click();
    for(const [side,name] of [[0,'before'],[1,'after']] as const){
      const polygons=page.locator('.document').nth(side).locator(side?'polygon.highlight-new':'polygon.highlight-old');
      await expect(polygons.first()).toBeInViewport({ratio:0.9});
      const expected=author.files[name].fragments[key].region;
      const points=await polygons.evaluateAll(els=>els.map(el=>el.getAttribute('points')!.split(/[ ,]+/).map(Number)));
      for(const q of points){const xs=q.filter((_,i)=>i%2===0),ys=q.filter((_,i)=>i%2===1);expect(Math.min(...xs)).toBeGreaterThanOrEqual(expected[0]-5);expect(Math.max(...xs)).toBeLessThanOrEqual(expected[2]+5);expect(Math.min(...ys)).toBeGreaterThanOrEqual(expected[1]-5);expect(Math.max(...ys)).toBeLessThanOrEqual(expected[3]+5);}
    }
  }
  await page.screenshot({path:test.info().outputPath('local-edits.png'),fullPage:true});
});

test('ordinary and numerous notices allow a short-window review, source visit, return and next change',async({page})=>{
  const burdens=[];
  for(const count of [4,48]){
    // Fresh pages keep the presentation wrapper and processing result separate.
    const current=await page.context().newPage();
    await current.setViewportSize({width:1280,height:800});
    expect(await current.evaluate(()=>[innerWidth,innerHeight])).toEqual([1280,800]);
    await load(current,{notices:count});
    const card=current.locator('.card').filter({hasText:'USD 1,000,000'});
    await current.getByRole('button',{name:'Review changes',exact:true}).click();
    await readingSpace(current);
    burdens.push((await current.locator('.gaps').boundingBox())!.height);
    await card.locator('.change-excerpt').nth(1).getByRole('button',{name:'View both sources',exact:true}).click();
    const selected=await card.getAttribute('data-change-id');
    await current.getByLabel('Search source text').fill('notice');await current.getByRole('button',{name:'Search',exact:true}).click();
    await expect(current.locator('.hits button').first()).toBeVisible();
    await current.locator('.repeat-summary > summary').click();
    await current.locator('.repeat-summary .occurrence-details > summary').first().click();
    await readingSpace(current);
    const scroll=await current.locator('.cards').evaluate(el=>el.scrollTop);
    await current.locator('.structure-notices > summary').click();
    await current.locator('.structure-notices .notice-location').last().click();
    await expect(current.locator('.location-hint')).toContainText('Review area');
    await readingSpace(current);
    await current.getByRole('button',{name:'Return to selected change',exact:true}).click();
    await expect(current.locator(`.card[data-change-id="${selected}"]`)).toHaveClass(/selected/);
    expect(await current.locator('.cards').evaluate(el=>el.scrollTop)).toBeCloseTo(scroll,0);
    for(const [side,name] of [[0,'before'],[1,'after']] as const){
      const polygons=current.locator('.document').nth(side).locator(side?'polygon.highlight-new':'polygon.highlight-old');
      await expect(polygons.first()).toBeInViewport({ratio:0.9});
      const bounds=author.files[name].fragments.days.region;
      await expect.poll(async()=>polygons.evaluateAll((els,b)=>els.length>0 && els.every(el=>{
        const q=el.getAttribute('points')!.split(/[ ,]+/).map(Number);
        return q.every((n,i)=>i%2===0?n>=b[0]-5&&n<=b[2]+5:n>=b[1]-5&&n<=b[3]+5);
      }),bounds)).toBe(true);
    }
    await current.locator('.card').filter({hasText:'Administration charge'}).click();
    for(const side of [0,1])await expect(current.locator('.document').nth(side).locator(side?'polygon.highlight-new':'polygon.highlight-old').first()).toBeInViewport({ratio:0.9});
    const r=await exported(current),original=await current.evaluate(()=>(window as any).__reviewFlowOriginal);
    expect(r.coverage).toEqual(original.coverage);expect(r.status).toBe('partial');
    await current.screenshot({path:test.info().outputPath(`review-${count}.png`),fullPage:true});await current.close();
  }
  expect(burdens[1]).toBeLessThanOrEqual(burdens[0]+10);
});

for (const [width,height] of [[1366,768],[1280,720]]) {
  test(`returns to the same amount after candidate, coverage, table and count review at ${width}×${height}`, async ({page}, info) => {
    await page.setViewportSize({width,height});
    await load(page,{fixed:true});
    const [input, docs] = await page.evaluate(() => [
      (window as any).__reviewFlowOriginal, (window as any).__reviewFlowSources,
    ]) as [CompareResultV2,[DocInput,DocInput]];
    const repeat = input.differences.find(d => d.id === 'fixed-repeat-copy')!;
    for (const evidence of [...input.unresolved, ...repeat.occurrences]) {
      for (const loc of [...evidence.left,...evidence.right]) expect(resolveLocation(loc,docs)).toBe(true);
    }
    const filter = page.getByLabel('Filter by change type');
    const card = page.locator('.card').filter({hasText:'USD 1,000,000'});
    const list = page.locator('.cards');
    const amount = card.locator('.change-excerpt').first();
    const layout = async () => {
      const geometry = await page.locator('.cards, .page-scroll').evaluateAll(elements=>({
        height:elements.map(el=>{const box=el.getBoundingClientRect();return Math.min(box.bottom,innerHeight)-Math.max(box.top,0);}),
        zoom:devicePixelRatio,
        horizontalOverflow:document.documentElement.scrollWidth-innerWidth,
      }));
      expect(geometry.height).toHaveLength(3);
      for (const value of geometry.height) expect(value).toBeGreaterThanOrEqual(320);
      expect(geometry.zoom).toBe(1);
      expect(geometry.horizontalOverflow).toBe(0);
      return geometry;
    };
    const sources = async () => {
      for (const [side, name] of [[0,'before'],[1,'after']] as const) {
        const polygons=page.locator('.document').nth(side).locator(side?'polygon.highlight-new':'polygon.highlight-old');
        const region=author.files[name].fragments.amount.region as number[];
        await expect(polygons.first()).toBeInViewport({ratio:0.8});
        await expect.poll(()=>polygons.evaluateAll((els,b)=>els.length>0 && els.every(el=>{
          const q=el.getAttribute('points')!.split(/[ ,]+/).map(Number);
          return q.every((n,i)=>i%2===0?n>=b[0]-5&&n<=b[2]+5:n>=b[1]-5&&n<=b[3]+5);
        }),region)).toBe(true);
      }
      await expect(amount.locator('.old')).toContainText('USD 1,000,000');
      await expect(amount.locator('.new')).toContainText('USD 1,500,000');
    };
    await expect(amount).toBeVisible();
    const initialLayout = await layout();
    await page.screenshot({path:info.outputPath('01-default.png')});
    await filter.selectOption('Replaced');
    await amount.getByRole('button',{name:'View both sources'}).click();
    const scrollTop=await list.evaluate(el=>{el.scrollTop=18;return el.scrollTop;});
    expect(scrollTop).toBeGreaterThan(0);
    const id=await card.getAttribute('data-change-id');
    await sources();

    await page.locator('.match-notices > summary').click();
    await expect(page.locator('.match-notices .notice-location')).toHaveCount(4);
    await page.locator('.match-notices .notice-location[data-side=right][data-page="1"]').click();
    await expect(page.locator('.location-hint')).toContainText('Unresolved correspondence source');
    await expect(page.locator('.document').nth(1).locator('[data-ready-page="1"] polygon.highlight-location').first()).toBeInViewport();
    const candidateLayout = await layout();
    await page.screenshot({path:info.outputPath('02-candidate.png')});

    await page.locator('.coverage-alerts > summary').click();
    await page.locator('.coverage-overview button').click();
    await expect(page.locator('.location-hint')).toContainText('Controlled coverage observation');
    await expect(page.locator('.document').nth(0).locator('[data-ready-page="1"] rect[data-review-focus="true"]')).toBeInViewport();
    const coverageLayout = await layout();
    await page.locator('.structure-notices > summary').click();
    await page.locator('.structure-notices .notice-location').click();
    const tableLayout = await layout();

    await page.locator('.repeat-summary > summary').click();
    await expect(page.locator('.repeat-count-head')).toContainText('2 occurrences → 3 occurrences');
    await page.locator('.repeat-summary .occurrence-details > summary').click();
    await page.locator('.repeat-summary').getByRole('button',{name:"Revised source 3"}).click();
    await expect(page.locator('.location-hint')).toContainText('Count summary source');
    await expect(page.locator('.document').nth(1).locator('[data-ready-page="2"] polygon.highlight-location').first()).toBeInViewport();
    const repeatLayout = await layout();
    await page.screenshot({path:info.outputPath('03-count.png')});

    await page.getByRole('button',{name:'Return to selected change'}).click();
    await expect(page.locator('.selected[data-change-id]')).toHaveAttribute('data-change-id',id!);
    await expect(filter).toHaveValue('Replaced');
    await expect.poll(async()=>Math.abs(await list.evaluate(el=>el.scrollTop)-scrollTop)).toBeLessThanOrEqual(1);
    await sources();
    const restoredLayout=await layout();
    await page.screenshot({path:info.outputPath('04-return.png')});
    writeFileSync(info.outputPath('review-state.json'),JSON.stringify({width,height,id,filter:'Replaced',scrollTop,
      returnedScrollTop:await list.evaluate(el=>el.scrollTop),initialLayout,candidateLayout,coverageLayout,tableLayout,repeatLayout,restoredLayout},null,2));

    await page.getByRole('button',{name:'Clear filter'}).click();
    await page.locator('.card').filter({hasText:'Administration charge'}).click();
    const original=await page.evaluate(()=>(window as any).__reviewFlowOriginal);
    // PDF.js can add finer PDF text-layer geometry as pages render. Compare
    // the core result and original source ranges independently of enrichment.
    const coreResult = (value: CompareResultV2) => JSON.parse(JSON.stringify(value,(key,data)=>key==='resolvedGeometry'?undefined:data));
    expect(coreResult(await exported(page))).toEqual(coreResult(original));
  });
}

async function loadReadabilityPdf(page: Page, fixture: string, selfSide?: string) {
  await page.goto('./');
  const folder = path.resolve('tests/fixtures/review-readability',fixture);
  await page.getByLabel('Baseline PDF',{exact:true}).setInputFiles(path.join(folder,(selfSide ?? 'baseline')+'.pdf'));
  await page.getByLabel('Revised PDF',{exact:true}).setInputFiles(path.join(folder,(selfSide ?? 'revised')+'.pdf'));
  await page.getByRole('button',{name:'Compare',exact:true}).click();
  await expect(page.locator('[data-status]')).toHaveAttribute('data-status',/^(complete_for_scope|partial)$/);
}

for (const side of ['baseline','revised']) test(`real A PDF compared to its own ${side} has zero review items and zero exported differences`,async({page})=>{
  await loadReadabilityPdf(page,'a-whitespace',side);
  await expect(page.locator('[data-review-count]')).toHaveText('0');
  await expect(page.locator('.card')).toHaveCount(0);
  expect((await exported(page)).differences).toEqual([]);
});

test('real A formatting is readable without wording changes',async({page})=>{
  await loadReadabilityPdf(page,'a-whitespace');
  const cards = page.locator('.card');
  expect(await cards.count()).toBeGreaterThan(0);
  expect(await cards.locator('.badge').allTextContents()).toEqual(
    Array(await cards.count()).fill('Only whitespace changed'));
  await cards.first().getByRole('button',{name:'View both sources'}).click();
  await expect(page.locator('.location-hint')).toContainText('Only whitespace changed');
  await expect(page.locator('.document').nth(0).locator('polygon.highlight-location').first()).toBeVisible();
  await expect(page.locator('.document').nth(1).locator('polygon.highlight-location').first()).toBeVisible();
});

test('real B candidates keep both occurrences per side visible and return to the wording edit',async({page})=>{
  await loadReadabilityPdf(page,'b-duplicate-context');
  const wording = page.locator('.card').filter({hasText:'preliminary'});
  await wording.click();
  const id = await wording.getAttribute('data-change-id');
  await expect(page.locator('.card').filter({hasText:'Harbor Example Insurance Ltd'})).toHaveCount(0);
  const group=page.locator('.match-notices');
  await group.locator('> summary').click();
  await expect(group.getByRole('heading',{name:'Correspondence not established'})).toBeVisible();
  for(const side of ['left','right']) await expect(group.locator(`[data-side=${side}]`)).toHaveCount(2);
  await group.locator('[data-side=right][data-page="1"]').click();
  await expect(page.locator('.location-hint')).toContainText('Unresolved correspondence source');
  await page.getByRole('button',{name:'Return to selected change'}).click();
  await expect(page.locator('.selected')).toHaveAttribute('data-change-id',id!);
});

test('real E highlights the identifier digit while leaving the distant 812 neutral',async({page},info)=>{
  await loadReadabilityPdf(page,'e-header-digit');
  const card=page.locator('.card').filter({hasText:'DOC-0042'});
  await expect(card.locator('.new')).toContainText('DOC-0043');
  expect(await card.locator('mark').allTextContents()).toEqual(['2','3']);
  await card.getByRole('button',{name:'View both sources'}).click();
  for(const [side,highlight] of [[0,'highlight-old'],[1,'highlight-new']] as const) {
    const overlay=page.locator('.document').nth(side).locator(`polygon.${highlight}`);
    await expect(overlay.first()).toBeInViewport();
    await expect.poll(()=>overlay.evaluateAll(elements=>elements.length>0 && elements.every(element=>
      (element.getAttribute('points') ?? '').split(/[ ,]+/).map(Number)
        .every((v,i)=>i%2===0?v>=83&&v<=150:v>=106&&v<=132)))).toBe(true);
  }
  await page.screenshot({path:info.outputPath('identifier.png')});
});

test('real C exposes added address labels with their local source ranges',async({page})=>{
  await loadReadabilityPdf(page,'c-address-reflow');
  for (const [oldValue,newValue] of [['12 Mariner Walk','Street: 12 Mariner Walk'],['48 Willow Crescent','Street: 48 Willow Crescent']]) {
    const card = page.locator('.card').filter({hasText:newValue});
    await expect(card.locator('.old')).toHaveText(oldValue);
    await expect(card.locator('.new mark')).toContainText('Street:');
    await card.getByRole('button',{name:'View both sources'}).click();
    await expect(page.locator('.document').nth(1).locator('polygon.highlight-new').first()).toBeVisible();
  }
  const changes = (await exported(page)).differences as DifferenceV2[];
  expect(changes.filter(d=>d.newText==='City: Ridgehaven').flatMap(d=>d.right).filter(loc=>loc.text==='City:')).toHaveLength(2);
});

test('real D retains row amount edits, count sources and image coverage in review',async({page})=>{
  await loadReadabilityPdf(page,'d-review-mixed');
  const truth = JSON.parse(readFileSync('tests/fixtures/review-readability/d-review-mixed/truth.json', 'utf8'));
  for (const event of truth.events.filter((e: {category:string}) => e.category === 'row_value')) {
    const card = page.locator('.card').filter({has:page.locator('.old',{hasText:event.baseline.text})});
    await expect(card.locator('.new')).toHaveText(event.revised.text);
    await card.getByRole('button',{name:'View both sources'}).click();
    for (const [side,source] of [event.baseline, event.revised].entries()) {
      const polygons = page.locator('.document').nth(side).locator(side ? 'polygon.highlight-new' : 'polygon.highlight-old');
      await expect(polygons.first()).toBeInViewport();
      await expect.poll(() => polygons.evaluateAll((els, expected: {page:number; region:number[]}) => {
        const [x, y, x2, y2] = expected.region;
        return els.length > 0 && els.every(el =>
          el.closest('[data-page-index]')?.getAttribute('data-page-index') === String(expected.page - 1) &&
          el.getAttribute('points')!.split(/[ ,]+/).map(Number).every((n, i) =>
            i % 2 === 0 ? n >= x-3 && n <= x2+3 : n >= y-3 && n <= y2+3));
      }, source)).toBe(true);
    }
  }
  await page.locator('.repeat-summary > summary').click();
  await expect(page.locator('.repeat-count-head').filter({hasText:'SERVICE COPY'})).toContainText('6 occurrences → 7 occurrences');
  await page.locator('.coverage-alerts > summary').click();
  await expect(page.locator('.coverage-overview').filter({hasText:'Image text coverage unconfirmed'})).toContainText('12 locations');
  await expect(page.locator('.repeat-summary')).not.toHaveAttribute('open');
});
