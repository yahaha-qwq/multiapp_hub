#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""多包项目管理面板数据构建。

信源（主）：
1. 飞书《多包过审&拒审状态表》 状态总表（sheetId f44a30，只读）
2. Meego 社交业务线 → Features 全部工作项

用法：
    python3 scripts/build_data.py            # 生成 data/panel.json
    python3 scripts/build_data.py --meego    # 使用本地 /tmp/features_parsed.json 离线调试

凭据：
- 飞书：环境变量 FEISHU_APP_ID / FEISHU_APP_SECRET，或 ~/.cc-connect/config.toml
- Meego：本机 meegle CLI 的登录态
"""
import argparse
import collections
import datetime
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'data', 'panel.json')
SHEET_TOKEN = 'G0tEsXmGwh02UMt73Kuch4xPnvd'
SHEET_ID = 'f44a30'
PROJECT_KEY = '6ad71f9428df8ecf823da67b'
SPACE, TABLE = '社交业务线', 'Features'
CST = datetime.timezone(datetime.timedelta(hours=8))
BASE = 'https://open.feishu.cn'

# 包名首词匹配时的别名（Meego 名称 → 状态表包名首词）
ALIAS = {
    'taste': 'tastetrace',
    'cloud': 'cloudpost',
    'ameber': 'amber',
    'sitin': 'sitin.ai',
}

COLUMNS = ['平台', '包名', '当前状态', '当前在架版本', '当前提审版本', '提审时间',
           '拒审时间', '拒审条款', '重提时间', '过审时间', '数据来源', '最近更新', '备注']


# ---------------------------------------------------------------- utils
def api(method, path, payload=None, token=None):
    headers = {'Content-Type': 'application/json; charset=utf-8'}
    if token:
        headers['Authorization'] = 'Bearer ' + token
    data = json.dumps(payload).encode() if payload is not None else None
    req = urllib.request.Request(BASE + path, data=data, headers=headers, method=method)
    try:
        return json.load(urllib.request.urlopen(req, timeout=30))
    except urllib.error.HTTPError as exc:
        try:
            return json.load(exc)
        except Exception:
            return {'code': -1, 'msg': f'HTTP {exc.code}'}


def feishu_creds():
    aid = os.environ.get('FEISHU_APP_ID')
    sec = os.environ.get('FEISHU_APP_SECRET')
    if aid and sec:
        return aid, sec
    for path in (os.path.expanduser('~/.lark-dsh-bridge/profiles/claude/config.json'),
                 os.path.expanduser('~/.lark-dsh-bridge/config.json')):
        if not os.path.exists(path):
            continue
        try:
            data = json.load(open(path, encoding='utf-8'))
            if data.get('appId') and data.get('appSecret'):
                return data['appId'], data['appSecret']
        except Exception:
            continue
    cfg_path = os.path.expanduser('~/.cc-connect/config.toml')
    cfg = open(cfg_path, encoding='utf-8').read()
    return (re.search(r'app_id\s*=\s*"([^"]+)"', cfg).group(1),
            re.search(r'app_secret\s*=\s*"([^"]+)"', cfg).group(1))


def tenant_token():
    aid, sec = feishu_creds()
    r = api('POST', '/open-apis/auth/v3/tenant_access_token/internal',
            {'app_id': aid, 'app_secret': sec})
    if r.get('code') != 0:
        raise RuntimeError(f'tenant token failed: {r.get("code")} {r.get("msg")}')
    return r['tenant_access_token']


def now_cst():
    return datetime.datetime.now(tz=CST)


# ---------------------------------------------------------------- sheet
def fetch_sheet():
    tt = tenant_token()
    meta = api('GET', f'/open-apis/sheets/v2/spreadsheets/{SHEET_TOKEN}/metainfo', token=tt)
    info = next(s for s in meta['data']['sheets'] if s['sheetId'] == SHEET_ID)
    rev = meta['data']['properties'].get('revision')
    rows_count = info['rowCount']
    r = api('GET', f'/open-apis/sheets/v2/spreadsheets/{SHEET_TOKEN}/values/{SHEET_ID}!A1:M{rows_count}?valueRenderOption=ToString', token=tt)
    vals = r.get('data', {}).get('valueRange', {}).get('values', [])
    return {'revision': rev, 'rowCount': rows_count, 'values': vals}


def status_group(s):
    s = (s or '').strip()
    if '已撤回' in s:
        return '已撤回'
    if any(k in s for k in ('已下架', '账号终止', '账号待终止', '暂停')):
        return '下架/终止'
    if '在架／已过审' in s:
        return '已过审'
    if '已重提' in s or '重提待审' in s:
        return '提审中'
    if '审核中' in s:
        return '提审中'
    if '拒审' in s or '被拒' in s:
        return '已拒审'
    return '其他'


def version_family(v):
    m = re.search(r'(\d+)\.(\d+)', v or '')
    return f'{m.group(1)}.{m.group(2)}' if m else '版本未标注'


def leading_version(v):
    m = re.search(r'(\d+\.\d+(?:\.\d+)?)', v or '')
    return m.group(1) if m else ''


# ---------------------------------------------------------------- meego
def fetch_meego():
    mql = (f"SELECT `work_item_id`, `name`, `work_item_status`, `updated_at`, `current_status_operator` "
           f"FROM `{SPACE}`.`{TABLE}`")
    out = subprocess.run(['meegle', 'workitem', 'query', '--project-key', PROJECT_KEY, '--mql', mql,
                          '--format', 'json', '--auto-paginate'], capture_output=True, text=True)
    if out.returncode != 0:
        raise RuntimeError(f'meegle failed: {out.stderr[:300]}')
    d = json.loads(out.stdout)
    items = list((d.get('data') or {}).get('1') or [])
    sid = d.get('session_id')
    count = ((d.get('list') or [{}])[0]).get('count') or len(items)
    page = 2
    while len(items) < count and sid:
        r = subprocess.run(['meegle', 'workitem', 'query', '--project-key', PROJECT_KEY,
                            '--session-id', sid, '--group-pagination-list',
                            json.dumps([{'group_id': '1', 'page_num': page}]), '--format', 'json'],
                           capture_output=True, text=True)
        if r.returncode != 0:
            break
        chunk = ((json.loads(r.stdout).get('data') or {}).get('1') or [])
        if not chunk:
            break
        items += chunk
        page += 1
    res = []
    for it in items:
        f = {x['key']: (x.get('value') or {}) for x in it.get('moql_field_list', [])}
        res.append({
            'id': f.get('work_item_id', {}).get('long_value'),
            'name': (f.get('name', {}).get('string_value') or '').strip(),
            'status': ((f.get('work_item_status', {}).get('key_label_value_list') or [{}])[0].get('label') or ''),
            'updated': f.get('updated_at', {}).get('string_value') or '',
            'ops': ','.join(u.get('name_cn') or u.get('name_en') or ''
                            for u in (f.get('current_status_operator', {}).get('user_value_list') or [])),
        })
    return res


RE_VER = re.compile(r'(?:\bv\s*)?(\d+\.\d+(?:\.\d+)?)')


def parse_meego_name(name):
    n = (name or '').strip()
    m = RE_VER.search(n)
    if not m:
        return n, ''
    base = n[:m.start()].rstrip()
    if base.endswith(('v', 'V')) and (len(base) == 1 or base[-2] in ' ·-–—:|,'):
        base = base[:-1].rstrip(' ·-–—:|,')
    return base, m.group(1)


def basekey(name):
    s = (name or '').lower().strip()
    s = re.sub(r'【.*?】', '', s)
    s = re.split(r'[\s\-–—:：·|,，/]+', s)[0]
    s = re.sub(r'[^a-z0-9.]', '', s)
    s = re.sub(r'max$', '', s)
    return s


def match_key(name):
    k = basekey(name)
    return ALIAS.get(k, k)


def stage_group(status):
    s = status or ''
    if s in ('待开发', '待评估', '设计中') or s.startswith('待开始'):
        return '待开发'
    if s in ('开发中', '开始'):
        return '开发中'
    if s in ('测试中', '待测试'):
        return '测试中'
    if s == '等待审核中' or '已提审' in s or '已过审' in s:
        return '提审中'
    if '已结束' in s:
        return '已结束'
    if s == '邮箱转发配置':
        return '邮箱转发配置'
    return '其他'


def display_status(status):
    """'1.1版本已提审' -> '已提审'；'待开始1.2版本' -> '待开始'；其余原样。"""
    s = status or ''
    m = re.match(r'^\d+\.\d+版本(.+)$', s)
    if m:
        return m.group(1)
    m = re.match(r'^待开始(\d+\.\d+)版本$', s)
    if m:
        return '待开始'
    return s


def ver_tuple(v):
    try:
        return tuple(int(x) for x in (v or '0').split('.'))
    except ValueError:
        return (0,)


# ------------------------------------------------- 提审→过审时长解析
# submitTime / approveTime 是自由文本，一个版本一条记录，例如：
#   '2026-11-02 11:15（1.0，Features群报已提交审核）'
#   '2026-11-10（1.0）/ 11-18（1.2.1，构建 6）'
#   '1.1.2：2026-12-12 19:39（Apple 过审卡...；Submitted Dec 11 06:xx PST）'
# 解析思路：按顶层分隔符切条 → 每条取第一个时间 → 优先取「条目里出现当前在架版本」
# 或「没有版本标注」的条目，取时间最晚的一条。解析不出就返回 None（不进统计）。
RE_DT_FULL = re.compile(r'(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})')
RE_DT_YMD = re.compile(r'(\d{4})-(\d{1,2})-(\d{1,2})')
RE_DT_MD = re.compile(r'(?<!\d)(\d{1,2})-(\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?')
RE_VER_TOKEN = re.compile(r'\d+\.\d+(?:\.\d+)?')
RE_LABEL_PREFIX = re.compile(r'^\s*(\d+\.\d+(?:\.\d+)?)\s*[：:]')
RE_LABEL_PAREN = re.compile(r'[（(]\s*(\d+\.\d+(?:\.\d+)?)(?=[，,）)\s])')


def ver_norm(v):
    parts = tuple(int(x) for x in (v or '').split('.'))
    while len(parts) > 1 and parts[-1] == 0:
        parts = parts[:-1]
    return parts


def split_time_segments(text):
    """按顶层换行/分号/斜杠切条；括号内（说明文字里）的不切。"""
    out, buf, depth = [], [], 0
    for ch in text or '':
        if ch in '（(「【':
            depth += 1
        elif ch in '）)」】':
            depth = max(0, depth - 1)
        if depth == 0 and ch in '\n;；/':
            seg = ''.join(buf).strip()
            if seg:
                out.append(seg)
            buf = []
            continue
        buf.append(ch)
    seg = ''.join(buf).strip()
    if seg:
        out.append(seg)
    return out


def parse_seg_datetime(seg, default_year):
    m = RE_DT_FULL.search(seg)
    if m:
        y, mo, da, h, mi = map(int, m.groups())
        return datetime.datetime(y, mo, da, h, mi), True
    m = RE_DT_YMD.search(seg)
    if m:
        y, mo, da = map(int, m.groups())
        try:
            return datetime.datetime(y, mo, da), False
        except ValueError:
            return None, False
    m = RE_DT_MD.search(seg)
    if m:
        mo, da = int(m.group(1)), int(m.group(2))
        h = int(m.group(3)) if m.group(3) else 0
        mi = int(m.group(4)) if m.group(4) else 0
        try:
            return datetime.datetime(default_year, mo, da, h, mi), bool(m.group(3))
        except ValueError:
            return None, False
    return None, False


def seg_label_version(seg):
    m = RE_LABEL_PREFIX.match(seg) or RE_LABEL_PAREN.search(seg)
    return m.group(1) if m else ''


def pick_time(text, target_ver, default_year):
    """从自由文本里挑出目标版本的时间，返回 {'dt','exact','seg'} 或 None。"""
    tn = ver_norm(target_ver) if target_ver else None
    parsed = []
    for seg in split_time_segments(text):
        # 整条以「时间未注明 / 未注明」开头 = 没写时间；句中补充说明（如「按日期起算，精确时间未注明」）仍按日期估算
        if seg.lstrip().startswith(('时间未注明', '未注明')):
            continue
        dt, exact = parse_seg_datetime(seg, default_year)
        if not dt:
            continue
        label = seg_label_version(seg)
        parsed.append({'dt': dt, 'exact': exact, 'seg': seg,
                       'label': ver_norm(label) if label else None})
    if not parsed:
        return None
    if tn:
        matched = [x for x in parsed
                   if any(ver_norm(v) == tn for v in RE_VER_TOKEN.findall(x['seg']))]
        if matched:
            # 同版本后续重提且未标版本（如「2026-12-08 重提」）也算，取更晚的那条
            cand = list(matched)
            for x in parsed:
                if (x['label'] is None and x not in matched and '重提' in x['seg']
                        and not RE_VER_TOKEN.search(x['seg'])):
                    cand.append(x)
            return max(cand, key=lambda x: x['dt'])
        unlabeled = [x for x in parsed if x['label'] is None]
        if unlabeled:
            return max(unlabeled, key=lambda x: x['dt'])
        return None
    return max(parsed, key=lambda x: x['dt'])


def build(meego_items, sheet, generated):
    values = sheet['values']
    packages = []
    for i, row in enumerate(values[1:], start=2):
        row = (list(row) + [''] * 13)[:13]
        row = [('' if c is None else str(c)) for c in row]
        if not row[1].strip():
            continue
        in_shelf = row[3].strip()
        in_review = row[4].strip()
        cur = leading_version(in_review) or leading_version(in_shelf) or ''
        pkg = {
            'platform': row[0].strip(),
            'name': row[1].strip(),
            'row': i,
            'statusRaw': row[2].strip(),
            'statusGroup': status_group(row[2]),
            'inShelf': leading_version(in_shelf),
            'inReview': leading_version(in_review),
            'currentVersion': cur,
            'versionFamily': version_family(in_review or in_shelf),
            'hasInShelf': bool(leading_version(in_shelf)),
            'submitTime': row[5],
            'rejectTime': row[6],
            'rejectClause': row[7],
            'resubmitTime': row[8],
            'approveTime': row[9],
            'source': row[10],
            'updated': row[11],
            'note': row[12],
            'meego': [],
            'meegoAhead': False,
            'currentStage': '',
            'nextVersionMissing': False,
            'reviewHours': None,
            'reviewHoursExact': False,
            'reviewAgeHours': None,
            'reviewAgeExact': False,
        }
        packages.append(pkg)

    # index: match_key -> [packages]
    idx = collections.defaultdict(list)
    for p in packages:
        idx[match_key(p['name'])].append(p)

    unmatched = []
    for x in meego_items:
        base, ver = parse_meego_name(x['name'])
        k = match_key(base)
        targets = idx.get(k) if k else None
        if not targets:
            unmatched.append({'id': x['id'], 'name': x['name'], 'status': x['status'],
                              'updated': x['updated'], 'ops': x['ops'],
                              'version': ver, 'base': base, 'key': k})
            continue
        for p in targets:
            v = ver
            if not v:
                m2 = re.search(r'(\d+\.\d+)版本', x['status'] or '')
                v = m2.group(1) if m2 else (p['versionFamily'] if p['versionFamily'] != '版本未标注' else '')
            p['meego'].append({
                'id': x['id'], 'name': x['name'], 'version': v,
                'status': x['status'], 'stage': display_status(x['status']),
                'stageGroup': stage_group(x['status']),
                'updated': x['updated'], 'ops': x['ops'],
            })

    # finalize per-package meego aggregates
    for p in packages:
        p['meego'].sort(key=lambda m: (ver_tuple(m['version']), m['updated']), reverse=True)
        # 状态表优先：状态表已是 已过审 / 下架·终止 / 已撤回 / 已拒审 的包，
        # 不因 Meego 还挂着「测试中」而归到测试中（如 Nora、Popmate）
        prog = [m for m in p['meego']
                if m['stageGroup'] in ('待开发', '开发中', '测试中', '提审中')
                and not (m['stageGroup'] == '测试中'
                         and p['statusGroup'] in ('已过审', '下架/终止', '已撤回', '已拒审'))]
        # 已下架/终止、已撤回 是终态：不再归入任何 Meego 阶段
        if p['statusGroup'] in ('下架/终止', '已撤回'):
            prog = []
        if prog:
            p['currentStage'] = prog[0]['stageGroup']
        # 待建新版本：已过审，在架版本 +1（minor+1）在 Meego 无建项
        if p['statusGroup'] == '已过审' and p['inShelf']:
            m = re.match(r'(\d+)\.(\d+)', p['inShelf'])
            if m:
                nxt = f'{m.group(1)}.{int(m.group(2)) + 1}'
                has = any((mv['version'] or '').startswith(nxt + '.') or mv['version'] == nxt
                          for mv in p['meego'])
                if not has:
                    p['nextVersionMissing'] = True

        # 提审 → 过审时长（小时）：取当前在架版本；缺提审/过审时间的一方则不计算
        if p['statusGroup'] == '已过审':
            target = p['inShelf'] or p['inReview']
            if target:
                s = pick_time(p['submitTime'], target, generated.year)
                a = pick_time(p['approveTime'], target, generated.year)
                if s and a:
                    hrs = (a['dt'] - s['dt']).total_seconds() / 3600
                    if 0 <= hrs < 24 * 120:
                        p['reviewHours'] = round(hrs, 1)
                        p['reviewHoursExact'] = bool(s['exact'] and a['exact'])

        # 目前已提审时长（小时）：提审中包，从当前提审版本的提审时间算到数据生成时间
        if p['statusGroup'] == '提审中':
            target = p['inReview'] or p['currentVersion']
            if target:
                s = pick_time(p['submitTime'], target, generated.year)
                if s:
                    hrs = (generated.replace(tzinfo=None) - s['dt']).total_seconds() / 3600
                    if 0 <= hrs < 24 * 365:
                        p['reviewAgeHours'] = round(hrs, 1)
                        p['reviewAgeExact'] = bool(s['exact'])

    # Meego 先行：Meego 已流转到提审、但状态表未登记
    ahead_groups = collections.defaultdict(list)
    for u in unmatched:
        if stage_group(u['status']) == '提审中' and u['key']:
            ahead_groups[u['key']].append(u)
    ahead = []
    for k, items in sorted(ahead_groups.items()):
        items.sort(key=lambda m: (ver_tuple(m['version']), m['updated']), reverse=True)
        top = items[0]
        ver = top['version'] or ''
        name = (top['base'] or top['name']).strip()
        ahead.append({
            'platform': 'iOS', 'name': name, 'row': None,
            'statusRaw': 'Meego 先行', 'statusGroup': '提审中',
            'inShelf': '', 'inReview': ver, 'currentVersion': ver,
            'versionFamily': version_family(ver), 'hasInShelf': False,
            'submitTime': '', 'rejectTime': '', 'rejectClause': '', 'resubmitTime': '',
            'approveTime': '', 'source': 'Meego 社交业务线/Features',
            'updated': top['updated'],
            'note': '状态表未登记，Meego 已流转到提审，先行展示；台账补录后自动并入主表。',
            'meego': [{'id': m['id'], 'name': m['name'], 'version': m['version'],
                       'status': m['status'], 'stage': display_status(m['status']),
                       'stageGroup': stage_group(m['status']), 'updated': m['updated'],
                       'ops': m['ops']} for m in items],
            'meegoAhead': True, 'currentStage': '提审中', 'nextVersionMissing': False,
        })

    # Meego 终态池（已结束 / 待评估）
    terminated = [x for x in meego_items if x['status'] in ('已结束', '待评估')]
    terminated.sort(key=lambda x: x['updated'], reverse=True)

    # 无 Meego 建项的包
    no_meego = [p for p in packages if not p['meego']]

    return {
        'meta': {
            'generatedAt': generated.strftime('%Y-%m-%d %H:%M'),
            'sheetRevision': sheet['revision'],
            'sheetRows': sheet['rowCount'],
            'meegoTotal': len(meego_items),
            'meegoTerminated': len(terminated),
            'meegoAhead': len(ahead),
            'unmatchedMeego': len(unmatched),
            'matchedMeego': len(meego_items) - len(unmatched),
        },
        'packages': packages,
        'meegoAhead': ahead,
        'meegoUnmatched': unmatched,
        'meegoTerminated': [{'id': x['id'], 'name': x['name'], 'status': x['status'],
                             'updated': x['updated'], 'ops': x['ops']} for x in terminated],
        'packagesWithoutMeego': [{'platform': p['platform'], 'name': p['name'], 'row': p['row']}
                                 for p in no_meego],
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--meego', action='store_true', help='用 /tmp/features_parsed.json 代替实时 Meego')
    args = ap.parse_args()
    generated = now_cst()
    sheet = fetch_sheet()
    if args.meego and os.path.exists('/tmp/features_parsed.json'):
        meego_items = [{'id': x['id'], 'name': x['name'], 'status': x['status'],
                        'updated': x['updated'], 'ops': x.get('ops', '')}
                       for x in json.load(open('/tmp/features_parsed.json'))]
    else:
        meego_items = fetch_meego()
    result = build(meego_items, sheet, generated)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w', encoding='utf-8') as fh:
        json.dump(result, fh, ensure_ascii=False, indent=1)
    m = result['meta']
    print('生成', OUT)
    print('  sheet rev', m['sheetRevision'], 'rows', m['sheetRows'],
          'packages', len(result['packages']), 'ahead', m['meegoAhead'])
    print('  meego', m['meegoTotal'], 'matched', m['matchedMeego'],
          'unmatched', m['unmatchedMeego'], 'terminated', m['meegoTerminated'])


if __name__ == '__main__':
    main()
