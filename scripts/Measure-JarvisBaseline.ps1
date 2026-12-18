# Windows PowerShell 5.1. For guided samples use -State Idle,Speaking,Active.
# Single-state runs start immediately. Labels describe the workload you supply.
[CmdletBinding()]
param(
    [ValidateSet('Current','Idle','Speaking','Active')]
    [string[]]$State = @('Current'),
    [ValidateRange(1,300)][int]$Seconds = 10,
    [switch]$SelfTest
)
$ErrorActionPreference = 'Stop'

function Select-JarvisProcessTree {
    param([object[]]$Rows)
    $children = @{}
    $pending = New-Object System.Collections.Queue
    foreach ($row in $Rows) {
        if ($row.Name -match '^(roamies|Pradip[ -]JARVIS)\.exe$') {
            $pending.Enqueue($row)
        } elseif ($row.Name -match '^(msedgewebview2|node|roamies-(node|hands|voice|overlay))\.exe$') {
            $children[$row.ParentProcessId] += @($row)
        }
    }
    $seen = @{}
    while ($pending.Count) {
        $parent = $pending.Dequeue()
        if ($seen[$parent.ProcessId]) { continue }
        $seen[$parent.ProcessId] = $true
        $parent
        foreach ($child in $children[$parent.ProcessId]) {
            # A surviving process can point at a recycled parent PID.
            if ($child.CreationDate -ge $parent.CreationDate) { $pending.Enqueue($child) }
        }
    }
}

function Get-JarvisSample {
    $fields = 'Name','ProcessId','ParentProcessId','CreationDate','PrivatePageCount','WorkingSetSize','KernelModeTime','UserModeTime'
    $rows = Get-CimInstance -ClassName Win32_Process -Property $fields
    $tree = @(Select-JarvisProcessTree $rows)
    if (!$tree.Count) { throw 'No running JARVIS process tree was found.' }
    $cpu = @{}
    $privateBytes = $workingBytes = 0L
    foreach ($proc in $tree) {
        $key = "$($proc.ProcessId)/$($proc.CreationDate.Ticks)"
        $cpu[$key] = [long]$proc.KernelModeTime + [long]$proc.UserModeTime
        $privateBytes += [long]$proc.PrivatePageCount
        $workingBytes += [long]$proc.WorkingSetSize
    }
    [pscustomobject]@{ Cpu = $cpu; PrivateMB = $privateBytes / 1MB; WorkingSetMB = $workingBytes / 1MB }
}

if ($SelfTest) {
    $fake = @(
        'roamies.exe 1 0 2','roamies-node.exe 2 1 3','roamies-hands.exe 3 2 4',
        'msedgewebview2.exe 4 1 4','msedgewebview2.exe 5 4 5','roamies-voice.exe 6 1 4',
        'Code.exe 7 1 4','node.exe 8 7 5','Widgets.exe 9 0 1','msedgewebview2.exe 10 9 2',
        'node.exe 11 1 1'
    ) | ForEach-Object {
        $n,$id,$parent,$time = $_.Split(' ')
        [pscustomobject]@{ Name=$n; ProcessId=[int]$id; ParentProcessId=[int]$parent; CreationDate=[int]$time }
    }
    $ids = (Select-JarvisProcessTree $fake | Sort-Object ProcessId).ProcessId
    if (($ids -join ',') -ne '1,2,3,4,5,6') { throw "Unexpected process tree: $ids" }
    Write-Output 'JARVIS process tree isolation: passed'
    Push-Location (Join-Path $PSScriptRoot '..\showcase\tauri\sidecar')
    try {
        @'
import assert from 'node:assert/strict';
import { createLocalIdleManager, createJarvisRouter } from './jarvis_router.mjs';
import { selectTurnTools } from './tools.mjs';
const core = 'open read_window remember_commitment show_list draw'.split(' ');
const edge = 'edge_list_tabs edge_manage_tabs edge_read_page edge_act edge_media edge_workflow edge_screenshot edge_history_bookmarks'.split(' ');
const files = 'read_file write_file list_files search_files run_command'.split(' ');
const all = [...core, ...edge, ...files, 'window_control', 'act_in_app', 'take_screenshot', 'use_connection', 'schedule_job'].map(name => ({name}));
const pick = (s, options = {images:true}) => selectTurnTools(all, s, options).map(t => t.name);
assert.deepEqual(pick('Read my Edge tabs'), [...core, ...edge]);
assert.deepEqual(pick('Open https://example.com in Edge'), [...core, ...edge]);
assert.deepEqual(pick('Search files in this directory'), [...core, ...files]);
assert.ok(pick('Click the current Edge tab').length <= 14);
assert.ok(!pick('Edge screenshot', {images:false}).some(n => n.includes('screenshot')));
assert.deepEqual(pick('Read Edge tabs, write a file, then schedule a job'), all.map(t => t.name));
const timers = [], requests = [];
const begin = createLocalIdleManager({
  schedule(fn, ms) { const timer = { fn, ms }; timers.push(timer); return timer; },
  cancel(timer) { timer.cancelled = true; },
  fetchImpl: async (url, options) => { requests.push([url, JSON.parse(options.body)]); return {ok:true}; },
});
begin('ollama', 'example')();
assert.equal(timers[0].ms, 240000);
const finish = begin('ollama', 'example');
assert.ok(timers[0].cancelled);
await timers[0].fn();
assert.equal(requests.length, 0);
const other = begin('ollama', 'example');
finish();
assert.equal(timers.length, 1);
other();
await timers[1].fn();
assert.equal(requests[0][1].keep_alive, 0);
assert.equal(requests[0][1].model, 'example');
begin('lmstudio', 'instance')();
await timers[2].fn();
assert.equal(requests[1][1].instance_id, 'instance');
const router = createJarvisRouter({getFreeRamMb: () => 2100, getActiveLocalEngine: () => ({
  online:true, id:'ollama', apiBase:'http://127.0.0.1:11434/v1', models:['heavy:7b'],
})});
const plan = await router.selectCandidates({hybridMode:'local_only', text:'hello'});
assert.equal(plan.ok, false);
assert.ok(plan.skipped.some(h => h.reason.startsWith('low_ram_')));
console.log('Wave 3 intent filtering, idle unload, cancellation and low RAM: passed');
'@ | node --input-type=module -
        if ($LASTEXITCODE -ne 0) { throw 'Wave 3 self-test failed.' }
    } finally { Pop-Location }
    return
}

foreach ($label in $State) {
    if ($State.Count -gt 1) { [void](Read-Host "Put JARVIS in the $label state and press Enter") }
    $before = Get-JarvisSample
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $cpuTicks = 0L
    $privateTotal = $before.PrivateMB
    $workingTotal = $before.WorkingSetMB
    $samples = 1
    do {
        Start-Sleep -Milliseconds 1000
        $after = Get-JarvisSample
        foreach ($key in $after.Cpu.Keys) {
            if ($before.Cpu.ContainsKey($key)) { $cpuTicks += $after.Cpu[$key] - $before.Cpu[$key] }
        }
        $privateTotal += $after.PrivateMB
        $workingTotal += $after.WorkingSetMB
        $samples++
        $before = $after
    } while ($clock.Elapsed.TotalSeconds -lt $Seconds)
    $clock.Stop()
    [pscustomobject]@{
        State = $label
        Processes = $after.Cpu.Count
        PrivateMB = [math]::Round($privateTotal / $samples, 2)
        WorkingSetMB = [math]::Round($workingTotal / $samples, 2)
        'CPU%' = [math]::Round(100.0 * $cpuTicks / $clock.Elapsed.Ticks / [Environment]::ProcessorCount, 2)
    }
}
