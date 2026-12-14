import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { wrapGoSolution } from '../src/lib/goHarness.ts';

const hasGo = spawnSync('go', ['version']).status === 0;

function runGo(solution, input, title, driver) {
  const directory = mkdtempSync(join(tmpdir(), 'sdetube-go-'));
  try {
    const path = join(directory, 'main.go');
    writeFileSync(path, wrapGoSolution(solution, input, title, driver));
    const result = spawnSync('go', ['run', path], { encoding: 'utf8', timeout: 60_000 });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    return result.stdout.trim();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test('Go compiles a LeetCode starter with standard packages and named arguments', { skip: !hasGo }, () => {
  const code = `package main
import stdjson "encoding/json"
func search(nums []int, target int) int {
    _ = stdjson.Valid([]byte("[]"))
    sort.Ints(nums)
    return sort.SearchInts(nums, target)
}`;
  assert.equal(runGo(code, 'target = 2, nums = [4,2,1]', 'Search'), '1');
});

test('Go builds a linked list and prints the mutated list as a LeetCode result', { skip: !hasGo }, () => {
  const code = 'func dropFirst(head *ListNode) *ListNode { return head.Next }';
  assert.equal(runGo(code, 'head = [4,7,2]', 'Drop First'), '[7,2]');
});

test('Go combines imports from a stored driver and the author solution', { skip: !hasGo }, () => {
  const solution = 'package main\nimport "strings"\nfunc upper(s string) string { return strings.ToUpper(s) }';
  const driver = 'package main\nimport "fmt"\n// === USER SOLUTION ===\nfunc main() { fmt.Print(upper("%%INPUT%%")) }';
  assert.equal(runGo(solution, 'a"b', 'Upper', driver), 'A"B');
});

test('Go decodes character boards and emits in-place updates as JSON characters', { skip: !hasGo }, () => {
  const code = "func solve(board [][]byte) { board[0][1] = 'X' }";
  assert.equal(runGo(code, 'board = [["A","B"],["C","D"]]', 'Solve'), '[["A","X"],["C","D"]]');
});
