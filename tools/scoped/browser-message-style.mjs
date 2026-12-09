// Ordinary message decoration: match the active frontend's scoped selectors
// and literal text without generating a message or using an external provider.
import assert from 'node:assert/strict';

export async function checkMessageStyle({page, origin, boot, stop}) {
    assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
    const phases = [];
    for (const backend of ['stock', 'go', 'stock']) {
        await boot(backend);
        try {
            assert.equal(new URL(page.url()).origin, origin);
            const observed = await page.evaluate(async () => {
                const {messageFormatting} = await import('/script.js');
                function render(source) {
                    const template = document.createElement('template');
                    template.innerHTML = messageFormatting(source, 'Bot', false, false, 0);
                    const nodes = [...template.content.querySelectorAll('*')];
                    return {
                        tags: nodes.map(node => node.localName),
                        css: [...template.content.querySelectorAll('style')]
                            .map(node => node.textContent).join('\n'),
                        boxClass: template.content.querySelector('div')?.className ?? null,
                        boxText: template.content.querySelector('div')?.textContent ?? null,
                    };
                }
                return {
                    simple: render('<style>\n.box { color: red; }\n</style>\n<div class="box">Tea</div>'),
                    nested: render('<style>\n.box > .item::before { content: "Tea time"; }\n</style>'),
                };
            });
            assert.deepEqual(observed.simple.tags, ['style', 'div'], backend);
            assert.equal(observed.simple.boxText, 'Tea', backend);
            assert.equal(typeof observed.simple.boxClass, 'string', backend);
            assert.ok(observed.simple.boxClass.split(/\s+/).includes('custom-box'), backend);
            assert.match(observed.simple.css, /\.mes_text\s+\.custom-box\s*\{[^}]*color:\s*red\b/, backend);
            assert.deepEqual(observed.nested.tags, ['style'], backend);
            assert.match(observed.nested.css,
                /\.mes_text\s+\.custom-box\s*>\s*\.custom-item::before\s*\{[^}]*content:\s*(["'])Tea time\1/, backend);
            phases.push({backend, ...observed});
        } finally {
            await stop();
        }
    }
    const [{backend: firstBackend, ...expected}, ...rest] = phases;
    for (const {backend, ...observed} of rest) {
        assert.deepEqual(observed, expected, `${backend} differs from the first ${firstBackend} render`);
    }
    return phases;
}
