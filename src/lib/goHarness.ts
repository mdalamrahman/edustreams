// Go's compiler rejects unused imports. Only add a standard package when the
// solution refers to it, and preserve the imports and aliases the author wrote.
const standardPackages = [
  'container/heap', 'container/list', 'fmt', 'math', 'math/big', 'math/bits',
  'sort', 'strconv', 'strings', 'bytes', 'unicode', 'unicode/utf8',
  'encoding/json', 'slices', 'maps', 'cmp',
];
const importDeclaration = /^[ \t]*import[ \t]+(?:\([^)]*\)|(?:(?:\w+|\.)[ \t]+)?"[^"\r\n]+")[ \t]*;?/gm;
const packageDeclaration = /^[ \t]*package[ \t]+\w+[ \t]*;?/m;
const userMarker = '// === USER SOLUTION ===';

function maskGoLiterals(code: string) {
  return code.replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`[^`]*`/g,
    token => token.replace(/[^\r\n]/g, ' '));
}

function findFunctions(code: string) {
  return [...maskGoLiterals(code).matchAll(/^\s*func\s+(\w+)\s*\(([^()]*)\)/gm)];
}

function parameterNames(parameters: string) {
  return parameters.split(',').map(param => param.trim().match(/^([a-zA-Z_]\w*)\b/)?.[1] || '').filter(Boolean);
}

export function goParameterNames(code: string) {
  return parameterNames(findFunctions(code)[0]?.[2] || '');
}

function splitArguments(input: string) {
  const args: string[] = [];
  let from = 0;
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if ('[{'.includes(char)) depth++;
    else if (']}'.includes(char)) depth--;
    else if (depth === 0 && (char === ',' || char === '\n')) {
      const value = input.slice(from, i).trim();
      if (value) args.push(value);
      from = i + 1;
    }
  }
  const last = input.slice(from).trim();
  if (last) args.push(last);
  return args;
}

function orderedArguments(input: string, names: string[]) {
  const named = new Map<string, string>();
  const positional: string[] = [];
  for (const value of splitArguments(input)) {
    const assignment = value.match(/^([a-zA-Z_]\w*)\s*=\s*([\s\S]+)$/);
    if (assignment) named.set(assignment[1], assignment[2]);
    else positional.push(value);
  }
  if (!named.size) return positional;
  const result = names.map(name => named.get(name) ?? positional.shift());
  if (result.some(value => value === undefined) || positional.length || [...named.keys()].some(name => !names.includes(name))) {
    return []; // The generated program reports the argument-count error.
  }
  return result as string[];
}

function assembleGo(solution: string, driver: string, extraImports: string[] = []) {
  const imports = new Map<string, string>();
  const stripHeader = (source: string) => {
    const masked = maskGoLiterals(source);
    const declarations = [...source.matchAll(importDeclaration)].filter(match => /^\s*import\b/.test(masked.slice(match.index)));
    let body = source;
    for (const match of declarations.reverse()) {
      for (const spec of match[0].replace(/\/\*[^]*?\*\/|\/\/[^\r\n]*/g, '').replace(/^\s*import\s*/, '')
        .matchAll(/(?:(\w+|\.)[ \t]+)?"([^"\r\n]+)"/g)) {
        imports.set(spec[2], spec[1] || '');
      }
      body = body.slice(0, match.index) + body.slice(match.index + match[0].length);
    }
    return body.replace(packageDeclaration, '').trim();
  };
  const driverBody = stripHeader(driver);
  const solutionBody = stripHeader(solution);
  const code = driverBody.replace(userMarker, () => solutionBody);
  const tokens = maskGoLiterals(code);
  const localNames = new Set([...imports].map(([path, alias]) => alias || path.split('/').at(-1)));
  for (const path of standardPackages) {
    const name = path.split('/').at(-1)!;
    if (!localNames.has(name) && !imports.has(path) && new RegExp(`\\b${name}\\.[A-Z]`).test(tokens)) imports.set(path, '');
  }
  const specs = [...imports].map(([path, alias]) => `${alias ? alias + ' ' : ''}${JSON.stringify(path)}`);
  specs.push(...extraImports);
  return `package main\n${specs.length ? `import (\n${specs.join('\n')}\n)\n` : ''}\n${code}\n`;
}

const listSupport = `type ListNode struct { Val int; Next *ListNode }
func (node *ListNode) UnmarshalJSON(data []byte) error {
    var values []int
    if err := sdetubeJSON.Unmarshal(data, &values); err != nil { return err }
    current := node
    for i, value := range values {
        current.Val = value
        if i+1 < len(values) { current.Next = &ListNode{}; current = current.Next }
    }
    return nil
}
func sdetubeListValues(node *ListNode) []int {
    values := []int{}
    for ; node != nil; node = node.Next { values = append(values, node.Val) }
    return values
}`;

const treeSupport = `type TreeNode struct { Val int; Left, Right *TreeNode }
func (node *TreeNode) UnmarshalJSON(data []byte) error {
    var values []*int
    if err := sdetubeJSON.Unmarshal(data, &values); err != nil { return err }
    if len(values) == 0 || values[0] == nil { return nil }
    node.Val = *values[0]
    queue := []*TreeNode{node}
    for i := 1; i < len(values) && len(queue) > 0; {
        parent := queue[0]
        queue = queue[1:]
        for _, child := range []**TreeNode{&parent.Left, &parent.Right} {
            if i == len(values) { break }
            if values[i] != nil {
                *child = &TreeNode{Val: *values[i]}
                queue = append(queue, *child)
            }
            i++
        }
    }
    return nil
}
func sdetubeTreeValues(node *TreeNode) []interface{} {
    values := []interface{}{}
    if node == nil { return values }
    queue := []*TreeNode{node}
    for len(queue) > 0 {
        current := queue[0]
        queue = queue[1:]
        if current == nil { values = append(values, nil); continue }
        values = append(values, current.Val)
        queue = append(queue, current.Left, current.Right)
    }
    for len(values) > 0 && values[len(values)-1] == nil { values = values[:len(values)-1] }
    return values
}`;

export function wrapGoSolution(code: string, input: string, title: string, driver?: string) {
  const functions = findFunctions(code);
  if (functions.some(match => match[1] === 'main')) {
    return packageDeclaration.test(code) ? code : `package main\n${code}`;
  }
  if (driver?.includes(userMarker) && findFunctions(driver).some(match => match[1] === 'main')) {
    return assembleGo(code, driver
      .replace(/"%%INPUT%%"|"INPUT_PLACEHOLDER"|`%%INPUT%%`|`INPUT_PLACEHOLDER`/g, () => JSON.stringify(input)));
  }
  const normalizedTitle = title.toLowerCase().replace(/[^a-z0-9]/g, '');
  const entry = functions.find(match => match[1].toLowerCase() === normalizedTitle) || functions[0];
  if (!entry) return code;
  const [ , name, parameters ] = entry;
  const args = orderedArguments(input, parameterNames(parameters));
  const masked = maskGoLiterals(code);
  const list = /\bListNode\b/.test(masked) && !/\btype\s+ListNode\b/.test(masked);
  const tree = /\bTreeNode\b/.test(masked) && !/\btype\s+TreeNode\b/.test(masked);

  return assembleGo(code, `${userMarker}
${list ? listSupport : ''}
${tree ? treeSupport : ''}
func main() {
    fn := sdetubeReflect.ValueOf(${name})
    raw := []string{${args.map(value => JSON.stringify(/^\[\s*\]$/.test(value) ? '[]' : value)).join(', ')}}
    if len(raw) != fn.Type().NumIn() || fn.Type().IsVariadic() {
        panic("Test input does not match the solution parameters")
    }
    args := make([]sdetubeReflect.Value, len(raw))
    for i, value := range raw {
        arg := sdetubeReflect.New(fn.Type().In(i))
        // Empty LeetCode lists and trees represent nil pointers.
        switch dest := arg.Interface().(type) {
        case *[]byte:
            var chars []string
            if err := sdetubeJSON.Unmarshal([]byte(value), &chars); err != nil {
                if err := sdetubeJSON.Unmarshal([]byte(value), dest); err != nil { panic(err) }
            } else {
                for _, char := range chars { *dest = append(*dest, sdetubeByte(char)) }
            }
        case *[][]byte:
            var rows [][]string
            if err := sdetubeJSON.Unmarshal([]byte(value), &rows); err != nil {
                if err := sdetubeJSON.Unmarshal([]byte(value), dest); err != nil { panic(err) }
            } else {
                for _, row := range rows {
                    cells := make([]byte, 0, len(row))
                    for _, char := range row { cells = append(cells, sdetubeByte(char)) }
                    *dest = append(*dest, cells)
                }
            }
        default:
            if arg.Elem().Kind() != sdetubeReflect.Ptr || value != "[]" {
                if err := sdetubeJSON.Unmarshal([]byte(value), dest); err != nil { panic(err) }
            }
        }
        args[i] = arg.Elem()
    }
    results := fn.Call(args)
    var output interface{}
    switch {
    case len(results) == 1: output = results[0].Interface()
    case len(results) > 1:
        values := make([]interface{}, len(results))
        for i, result := range results { values[i] = result.Interface() }
        output = values
    case len(args) > 0: output = args[0].Interface()
    }
    ${list ? 'if node, ok := output.(*ListNode); ok { output = sdetubeListValues(node) }' : ''}
    ${tree ? 'if node, ok := output.(*TreeNode); ok { output = sdetubeTreeValues(node) }' : ''}
    switch value := output.(type) {
    case []byte:
        output = sdetubeChars(value)
    case [][]byte:
        rows := make([][]string, len(value))
        for i, row := range value { rows[i] = sdetubeChars(row) }
        output = rows
    }
    if value := sdetubeReflect.ValueOf(output); value.Kind() == sdetubeReflect.Slice && value.IsNil() {
        output = sdetubeReflect.MakeSlice(value.Type(), 0, 0).Interface()
    }
    if err := sdetubeJSON.NewEncoder(sdetubeOS.Stdout).Encode(output); err != nil { panic(err) }
}

func sdetubeByte(char string) byte {
    if len(char) != 1 { panic("Expected a one-byte character") }
    return char[0]
}

func sdetubeChars(value []byte) []string {
    chars := make([]string, len(value))
    for i, char := range value { chars[i] = string(rune(char)) }
    return chars
}
`, ['sdetubeJSON "encoding/json"', 'sdetubeOS "os"', 'sdetubeReflect "reflect"']);
}
