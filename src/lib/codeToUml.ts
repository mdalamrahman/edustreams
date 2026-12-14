/** PlantUML theme compatible with Kroki dark mode */
const UML_THEME = `
skinparam backgroundColor #0b0f19
skinparam defaultFontName "Inter", "Segoe UI", sans-serif
skinparam defaultFontSize 12
skinparam defaultFontColor #f8fafc
skinparam shadowing false
skinparam roundCorner 8
skinparam padding 4
skinparam nodesep 40
skinparam ranksep 40
skinparam linetype ortho

skinparam class {
  BackgroundColor #1e293b
  BorderColor #38bdf8
  BorderThickness 1.5
  HeaderBackgroundColor #0f172a
  FontColor #f1f5f9
  FontSize 12
  FontStyle bold
  AttributeFontColor #cbd5e1
  AttributeFontSize 11
  AttributeIconSize 0
}

skinparam interface {
  BackgroundColor #1e293b
  BorderColor #a855f7
  BorderThickness 1.5
  HeaderBackgroundColor #3b0764
  FontColor #f3e8ff
  FontSize 12
  FontStyle bold
}

skinparam enum {
  BackgroundColor #1e293b
  BorderColor #f59e0b
  BorderThickness 1.5
  HeaderBackgroundColor #1c1400
  FontColor #fef3c7
  FontSize 12
  FontStyle bold
}

skinparam package {
  BackgroundColor #0f172a
  BorderColor #475569
  BorderThickness 1.2
  FontColor #94a3b8
  FontSize 11
  FontStyle bold
}

skinparam arrow {
  Color #38bdf8
  Thickness 1.5
  FontColor #94a3b8
  FontSize 10
}
`;

interface ClassDef {
  name: string;
  kind: string;
  bases: string[];
  interfaces: string[];
  fields: Map<string, { type: string; visibility: string; owned: boolean }>;
  methods: string[];
  dependencies: string[];
}

function definition(name: string, kind: string, bases = '', interfaces = ''): ClassDef {
  const names = (list: string) => list.replace(/<[^<>]*>/g, '').split(',')
    .map(item => item.trim().split(/[\s.:]+/).pop() || '').filter(Boolean);
  return { name, kind, bases: names(bases), interfaces: names(interfaces),
    fields: new Map(), methods: [], dependencies: [] };
}

// Only emit declaration text. Keep comments, literals and diagram directives out of UML.
function signature(text: string) {
  return text.replace(/[^\w\s.,:<>()[\]*&?=|~-]/g, '').replace(/\s+/g, ' ').trim();
}

function parseBraces(source: string, cpp: boolean) {
  const classes: ClassDef[] = [];
  const stack: { item: ClassDef; depth: number; access: string }[] = [];
  let depth = 0;
  const code = source.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, ' ')
    .replace(/^\s*#.*$/gm, '').replace(/@[\w.]+(?:\([^)]*\))?/g, '')
    .replace(/template\s*<[^>]*>/g, '');
  for (const [, fragment, delimiter] of code.matchAll(/([^{};]*)([{};])/g)) {
    let line = fragment.trim().replace(/\s+/g, ' ');
    const header = delimiter === '{' && line.match(/\b(abstract class|enum class|class|struct|enum|interface)\s+(\w+)(?:<[^>]*>)?(.*)$/);
    const context = stack[stack.length - 1];
    if (header) {
      const [, kind, name, tail] = header;
      const bases = cpp ? tail.replace(/^\s*(?:final\s*)?:?/, '') : tail.match(/extends\s+(.+?)(?=\s+implements|$)/)?.[1];
      const item = definition(name, kind === 'struct' ? 'class' : kind.replace('enum class', 'enum'),
        bases, tail.match(/implements\s+(.+)/)?.[1]);
      classes.push(item);
      stack.push({ item, depth: depth + 1, access: cpp ? kind === 'class' ? '-' : '+' : kind === 'interface' ? '+' : '~' });
    } else if (context && depth === context.depth && line) {
      const { item } = context;
      const access = line.match(/^(public|private|protected)\s*:(?!:)\s*/);
      if (access) {
        context.access = access[1] === 'private' ? '-' : access[1] === 'protected' ? '#' : '+';
        line = line.slice(access[0].length);
      }
      const visibility = /\bprivate\b/.test(line) ? '-' : /\bprotected\b/.test(line) ? '#' :
        /\bpublic\b/.test(line) ? '+' : context.access;
      const prefix = visibility + (/\bstatic\b/.test(line) ? ' {static}' : '');
      const clean = line.replace(/\b(public|private|protected|static|final|abstract|inline|virtual|explicit|synchronized|constexpr|mutable|volatile|transient)\s+/g, '').trim();
      const method = clean.match(/^([^=()]*?)\b(\w+)\s*\((.*?)\)/);
      if (item.kind === 'enum' && !item.methods.length && !method) {
        for (const value of clean.split(',')) {
          const key = value.trim().match(/^\w+/)?.[0];
          if (key) item.fields.set(key, { type: '', visibility: '', owned: false });
        }
      } else if (method) {
        const [, rawResult, methodName, args] = method;
        const destructor = cpp && rawResult.trim() === '~';
        const name = destructor ? '~' + methodName : methodName;
        const result = destructor ? '' : rawResult;
        if (/=\s*0$/.test(line)) item.kind = 'abstract class';
        item.methods.push(prefix + ' ' + name + '(' + signature(args) + ')' + (result.trim() ? ' : ' + signature(result) : ''));
        item.dependencies.push(result, ...args.split(',').map(arg => arg.trim().replace(/\s+\w+$/, '')));
      } else {
        const field = clean.split('=')[0].trim().match(/^(.+?[\s*&])(\w+)(\[\])?$/);
        if (field) {
          const type = signature(field[1]) + (field[3] || '');
          item.fields.set(field[2], { type, visibility: prefix, owned: /\bunique_ptr\b/.test(type) || /=\s*new\s+\w+\s*\(/.test(clean) });
        }
      }
    }
    if (delimiter === '{') depth++;
    if (delimiter === '}') {
      if (context?.depth === depth) stack.pop();
      depth--;
    }
  }
  return classes;
}

function parsePython(source: string) {
  const classes: ClassDef[] = [];
  let item: ClassDef | undefined;
  let classIndent = 0;
  let methodIndent = -1;
  const params = new Map<string, string>();
  for (const raw of source.replace(/"""[\s\S]*?"""|'''[\s\S]*?'''/g, '').split('\n')) {
    const line = raw.split('#')[0].trim();
    if (!line) continue;
    const indent = raw.length - raw.trimStart().length;
    const header = line.match(/^class\s+(\w+)\s*(?:\(([^)]*)\))?\s*:/);
    if (header) {
      const bases = header[2] || '';
      item = definition(header[1], /\bEnum\b/.test(bases) ? 'enum' : /\bABC\b/.test(bases) ? 'abstract class' : 'class', bases);
      classes.push(item);
      classIndent = indent;
      methodIndent = -1;
      continue;
    }
    if (indent <= classIndent) item = undefined;
    if (!item) continue;
    if (indent <= methodIndent) methodIndent = -1;
    const method = line.match(/^(?:async\s+)?def\s+(\w+)\s*\((.*)\)\s*(?:->\s*(.+?))?\s*:/);
    if (method) {
      methodIndent = indent;
      params.clear();
      const [, name, args, result] = method;
      const argumentsText = args.replace(/^(self|cls)\b,?\s*/, '').replace(/=\s*("[^"]*"|'[^']*'|[^,]*)/g, '');
      for (const [, key, type] of argumentsText.matchAll(/(\w+)\s*:\s*((?:\[[^\]]*\]|[^,[])+)/g)) params.set(key, signature(type));
      item.methods.push((/^_[^_]/.test(name) ? '- ' : '+ ') + name + '(' + signature(argumentsText) + ')' + (result ? ' : ' + signature(result) : ''));
      item.dependencies.push(...params.values(), result || '');
      continue;
    }
    if (methodIndent >= 0 && !line.startsWith('self.')) continue;
    const field = line.match(/^(?:self\.)?(\w+)\s*(?::\s*([^=]+))?(?:=\s*(.*))?$/);
    if (!field || !(field[2] || field[3])) continue;
    const [, name, annotation, value = ''] = field;
    const created = value.match(/^([A-Z]\w*)\(/)?.[1];
    const type = signature(annotation || params.get(value) || created || item.fields.get(name)?.type || '');
    item.fields.set(name, { type, visibility: name.startsWith('_') ? '-' : '+', owned: !!created });
  }
  return classes;
}

export function convertCodeToUml(code: string, language: 'java' | 'cpp' | 'python' = 'java', title = 'System Architecture'): string {
  const classes = language === 'python' ? parsePython(code) : parseBraces(code, language === 'cpp');
  const known = new Set(classes.map(c => c.name));
  const lines = ['@startuml', UML_THEME, 'title ' + signature(title), 'hide empty members'];
  const relations = new Set<string>();
  if (!classes.length) lines.push('note "No class definitions found." as Empty');
  for (const c of classes) {
    const linked = new Set([c.name]);
    lines.push(c.kind + ' ' + c.name + ' {');
    for (const base of [...c.bases, ...c.interfaces]) {
      if (!known.has(base)) continue;
      relations.add(base + (c.interfaces.includes(base) ? ' <|.. ' : ' <|-- ') + c.name);
      linked.add(base);
    }
    for (const [name, field] of c.fields) {
      lines.push('  ' + field.visibility + ' ' + name + (field.type ? ' : ' + field.type : ''));
      const many = /\[\]|\b(?:List|Collection|Iterable|Set|Map|HashMap|ArrayList|vector|array|list|set|map|dict|Dict|Sequence|Deque|Queue|unordered_map)\b/.test(field.type);
      for (const target of field.type.match(/\w+/g) || []) {
        if (!known.has(target)) continue;
        linked.add(target);
        relations.add(c.name + (field.owned ? ' *-- ' : ' --> ') + (many ? '"0..*" ' : '') + target + ' : ' + name);
      }
    }
    lines.push(...c.methods.map(m => '  ' + m), '}');
    for (const target of c.dependencies.join(' ').match(/\w+/g) || []) {
      if (known.has(target) && !linked.has(target)) relations.add(c.name + ' ..> ' + target);
    }
  }
  return [...lines, ...relations, '@enduml'].join('\n');
}
