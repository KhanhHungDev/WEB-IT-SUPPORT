'use strict';

const h = React.createElement;
const { useEffect, useState } = React;
const types = ['Máy tính', 'Máy chủ', 'Switch', 'Máy in', 'Điện thoại', 'Camera', 'DVR/NVR', 'Phần mềm', 'Tài khoản', 'Tên miền', 'Khác'];
const statuses = ['Sẵn sàng cấp lại', 'Đang dùng', 'Hỏng', 'Ngừng sử dụng', 'Đang sửa', 'Thất lạc'];
const isDevice = type => !['Tài khoản', 'Phần mềm', 'Tên miền'].includes(type);

const date = value => value ? value.split('-').reverse().join('/') : '—';
const remaining = (asset, today) => (Date.parse(asset.expiry) - Date.parse(today)) / 86400000;
const href = asset => '#tai-san/' + asset.id;
const currentHolder = asset => asset.holder || (!asset.returnedDate && asset.status === 'Đang dùng' ? asset.importedHolder : '') || '';
const canReturnDevice = asset => isDevice(asset.type) && Boolean(currentHolder(asset));
const transferHref = asset => href(asset) + '?giao-nhan=1';
const archivePath = asset => '/api/assets/' + asset.id + (canReturnDevice(asset) ? '?thu-hoi=1' : '');
const statusClass = value => value === 'Đang dùng' ? 'green' : 'neutral';
const deadlineClass = days => days < 0 ? 'red' : days <= 7 ? 'orange' : 'neutral';
const formatDeadline = days => days < 0 ? 'Quá hạn ' + Math.abs(days) + ' ngày' : 'Còn ' + days + ' ngày';

function Badge({ children, tone = 'neutral' }) {
  return h('span', { className: 'badge ' + tone }, children);
}

const icons = {
  dashboard: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  asset: 'M3 7l9-4 9 4v10l-9 4-9-4z M3 7l9 4 9-4 M12 11v10',
  clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z M12 7v5l3 2',
  alert: 'M12 3l10 18H2z M12 9v5 M12 17v.1',
  logo: 'M8 4H4v4 M16 4h4v4 M20 16v4h-4 M8 20H4v-4 M8 13h2l2-4 2 6 2-3h1',
  search: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13z M16 16l4 4',
  device: 'M4 5h16v11H4z M8 20h8 M12 16v4',
  menu: 'M4 6h16 M4 12h16 M4 18h16',
  stock: 'M3 8l9-5 9 5v13H3z M7 21V11h10v10 M7 15h10',
  exchange: 'M4 7h15l-4-4 M20 17H5l4 4 M19 7l-4 4 M5 17l4-4',
  catalog: 'M5 4h14v16H5z M9 4v16 M12 8h4 M12 12h4',
  chart: 'M4 4v16h16 M8 16v-4 M12 16V7 M16 16v-6',
  key: 'M14 10a5 5 0 1 0-5 5l-6 6v-4l4-4 M16 7h.1',
  settings: 'M4 6h16 M4 12h16 M4 18h16 M8 4v4 M16 10v4 M10 16v4',
  users: 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2z',
  log: 'M6 3h9l4 4v14H6z M9 11h7 M9 15h7',
  bell: 'M5 17h14l-2-3V9a5 5 0 0 0-10 0v5z M10 21h4',
  help: 'M22 12a10 10 0 1 0-20 0 10 10 0 0 0 20 0z M9 9a3 3 0 1 1 3 3v2 M12 17h.1',
  plus: 'M12 5v14 M5 12h14',
  exit: 'M10 4H4v16h6 M9 12h12 M17 8l4 4-4 4'
};

function Icon({ name }) {
  return h('svg', { viewBox: '0 0 24 24', width: 20, height: 20, fill: 'none', stroke: 'currentColor',
    strokeWidth: 1.65, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
    h('path', { d: icons[name] }));
}

function Header({ title, subtitle, action }) {
  return h('header', { className: 'heading' },
    h('div', null, h('h1', null, title), h('p', null, subtitle)),
    action
  );
}

const inventoryKinds = ['Máy tính', 'Máy tính cất kho', 'Máy chủ / NAS', 'Máy in',
  'Máy in đa chức năng', 'Máy scan', 'Máy photocopy'];
const inventoryQuantity = asset => Number(asset.quantity) || 1;

function inventoryGroups(assets) {
  const groups = new Map();
  [...assets].sort((a, b) => (a.excelOrder ?? Infinity) - (b.excelOrder ?? Infinity)).forEach(asset => {
    const name = asset.department || 'Chưa phân phòng';
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(asset);
  });
  return [...groups];
}

function inventoryKind(asset) {
  if (['Máy tính', 'Laptop'].includes(asset.type)) {
    if (asset.status === 'Đang dùng') return inventoryKinds[0];
    if (asset.status === 'Sẵn sàng cấp lại' || (asset.status === 'Ngừng sử dụng' && asset.department === 'Máy lưu kho')) return inventoryKinds[1];
    return 'Máy tính khác';
  }
  if (['Máy chủ', 'NAS'].includes(asset.type)) return inventoryKinds[2];
  return asset.type === 'Scanner' ? 'Máy scan' : asset.type;
}

function InventoryOverview({ assets, linkDepartments = false }) {
  const [showModels, setShowModels] = useState(false);
  const tracked = assets.filter(asset => [...inventoryKinds, 'Máy tính khác'].includes(inventoryKind(asset)));
  const count = (items, kind) => items.reduce((total, asset) =>
    total + (!kind || inventoryKind(asset) === kind ? inventoryQuantity(asset) : 0), 0);
  const groups = inventoryGroups(tracked);
  const maximum = Math.max(1, ...groups.map(([, items]) => count(items)));
  const models = new Map();
  tracked.filter(asset => inventoryKinds.slice(3).includes(inventoryKind(asset))).forEach(asset => {
    const label = asset.model || asset.name;
    models.set(label, (models.get(label) || 0) + inventoryQuantity(asset));
  });
  const metrics = inventoryKinds.map(kind => [kind === 'Máy tính' ? 'Máy tính đang dùng' : kind, count(tracked, kind)]);
  return h('section', { className: 'asset-overview' },
    h('div', { className: 'overview-heading' }, h('h2', null, 'Thiết bị theo phòng ban'),
      models.size ? h('button', { className: 'button', 'aria-expanded': showModels, onClick: () => setShowModels(!showModels) },
        showModels ? 'Ẩn danh sách model' : 'Xem tất cả loại') : null),
    h('div', { className: 'metric-strip', role: 'region', tabIndex: 0, 'aria-label': 'Số lượng theo loại' },
      [...metrics, ...(showModels ? models : [])].map(([label, value]) =>
        h('span', { key: label, className: 'metric-chip' }, label, ' ', h('strong', null, value)))),
    h('div', { className: 'asset-departments' }, groups.map(([name, items]) =>
      h('article', { className: 'panel asset-department', key: name },
        h('h3', null, linkDepartments ? h('a', { href: '#tai-san?phong-ban=' + encodeURIComponent(name) }, name) : name),
        h('p', { className: 'department-count' }, h('strong', null, count(items)), ' thiết bị'),
        h('div', { className: 'department-types' }, [...inventoryKinds, 'Máy tính khác'].filter(kind => count(items, kind)).slice(0, 3).map(kind =>
          h('span', { key: kind, className: 'metric-chip' }, kind + ' ' + count(items, kind)))),
        h('progress', { max: maximum, value: count(items), 'aria-label': 'Tổng thiết bị tại ' + name }),
        h('details', null, h('summary', null, 'Xem thêm'),
          h('ul', null, [...inventoryKinds, 'Máy tính khác'].filter(kind => count(items, kind))
            .map(kind => h('li', { key: kind }, kind + ': ' + count(items, kind)))))))));
}

const deviceHeadings = ['STT', 'Tên máy', 'Địa chỉ IP', 'MAC', 'Nhà sản xuất', 'Trạng thái', 'Loại',
  'Người sử dụng', 'Hệ điều hành', 'Cấu hình', 'RAM', 'Số lượng'];

function deviceCells(asset, index) {
  return [index + 1, asset.name, asset.ip, asset.mac, asset.brand, asset.status, asset.type,
    asset.holder || (!asset.returnedDate && asset.importedHolder) || '', asset.specs?.os, asset.specs?.cpu, asset.specs?.ram, inventoryQuantity(asset)];
}

function ExcelInventory({ assets, actions }) {
  const [closedGroups, setClosedGroups] = useState([]);
  const [openAsset, setOpenAsset] = useState('');
  const drawerAsset = assets.find(asset => asset.id === openAsset);
  const headings = [...deviceHeadings];
  let index = 0;
  if (actions) headings.push('Thao tác');
  const groups = inventoryGroups(assets).map(([name, items]) => ({
    name,
    label: h('button', { className: 'department-toggle', type: 'button', 'aria-expanded': !closedGroups.includes(name),
      onClick: () => setClosedGroups(current => current.includes(name) ? current.filter(group => group !== name) : [...current, name]) },
      h('span', { 'aria-hidden': true }, closedGroups.includes(name) ? '▸' : '▾'),
      h('strong', null, name), h('span', { className: 'metric-chip' }, items.reduce((total, item) => total + inventoryQuantity(item), 0) + ' thiết bị')),
    collapsed: closedGroups.includes(name),
    rows: items.map(asset => {
      const values = deviceCells(asset, index++);
      const open = () => setOpenAsset(asset.id);
      const cells = values.map(value => value === '' || value == null ? h('span', { className: 'cell-empty' }, '—') :
        h('span', { className: 'cell-value', title: String(value) }, value));
      cells[1] = h('div', { className: 'device-name' },
        h('button', { className: 'inline-link cell-value', type: 'button', onClick: open, title: asset.name }, asset.name),
        h('small', { className: 'cell-value', title: asset.id }, asset.id));
      cells[5] = h(Badge, { tone: asset.status === 'Hỏng' ? 'red' : asset.status === 'Đang sửa' ? 'orange' : statusClass(asset.status) }, asset.status || '—');
      cells[6] = h('span', { className: 'device-kind', title: asset.type }, h(Icon, { name: ['Máy tính', 'Laptop'].includes(asset.type) ? 'device' : 'asset' }),
        h('span', { className: 'cell-value' }, asset.type));
      cells[7] = h(PersonChip, { name: values[7] });
      if (actions) cells.push(actions(asset));
      return { id: asset.id, cells, onClick: event => { if (!event.target.closest('a,button,input')) open(); } };
    })
  }));
  return h(React.Fragment, null,
    h('div', { className: 'panel excel-inventory', role: 'region', 'aria-label': 'Bảng tài sản theo phòng ban', tabIndex: 0 },
      h(DataTable, { headings, groups, className: 'excel-grid', keepHeader: true, empty: 'Không có tài sản phù hợp. Thử xóa bộ lọc hoặc thêm tài sản.' })),
    drawerAsset ? h(DeviceDrawer, { key: drawerAsset.id, asset: drawerAsset, actions, onClose: () => setOpenAsset('') }) : null);
}

function DeviceDrawer({ asset, onClose, actions }) {
  const dialog = React.useRef(null);
  const [extras, setExtras] = useState(null);
  const [error, setError] = useState('');
  const base = '/api/assets/' + encodeURIComponent(asset.id);
  useEffect(() => {
    dialog.current?.showModal();
    let active = true;
    requestJson(base + '/extras').then(data => { if (active) setExtras(data); }, failure => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [base]);
  return h('dialog', { ref: dialog, className: 'device-drawer', 'aria-labelledby': 'drawer-title', onClose },
    h('div', { className: 'drawer-content' },
      h('header', { className: 'panel-head' }, h('div', null, h('small', null, asset.id), h('h2', { id: 'drawer-title' }, asset.name)),
        h('button', { className: 'button', type: 'button', onClick: () => dialog.current.close(), autoFocus: true }, 'Đóng')),
      h('div', { className: 'drawer-summary' },
        h(Facts, { items: [['Phòng ban', asset.department], ['Loại', asset.type], ['Trạng thái', asset.status],
          ['Người sử dụng', asset.holder || asset.importedHolder], ['IP', asset.ip], ['MAC', asset.mac], ['Số lượng', inventoryQuantity(asset)]] }),
        isDevice(asset.type) ? h('img', { src: base + '/qr', width: 112, height: 112, alt: 'Mã QR của ' + asset.id }) : null),
      h('section', null, h('h3', null, 'Lịch sử cấp phát / thu hồi'),
        asset.events.length ? h('ul', null, asset.events.slice(0, 5).map(entry => h('li', { key: entry[6] + entry[2] },
          date(entry[0]) + ' · ' + entry[1] + ' · ' + entry[2] + (entry[7] ? ' (Đã hủy)' : '')))) : h('p', null, 'Chưa có lượt giao nhận.')),
      h('section', null, h('h3', null, 'Sự cố và sửa chữa'), h(ErrorMessage, { error }),
        !extras && !error ? h('p', { role: 'status' }, 'Đang tải…') :
        extras?.incidents?.length ? h('ul', null, extras.incidents.slice(0, 5).map(item => h('li', { key: item.id }, item.title + ' · ' + item.status))) :
        !error ? h('p', null, 'Chưa có sự cố được ghi nhận.') : null),
      h('div', { className: 'actions' },
        h('a', { className: 'button primary', href: href(asset), onClick: () => dialog.current.close() }, 'Mở hồ sơ đầy đủ'),
        actions ? actions(asset) : null)));
}


function PersonChip({ name }) {
  return name ? h('span', { className: 'person-chip', title: name },
    h('span', { 'aria-hidden': true }, name.trim().charAt(0).toUpperCase()), h('span', null, name)) : h('span', { className: 'cell-empty' }, '—');
}

function Dashboard({ assets, today, stockProducts, remind, canEdit }) {
  const [workType, setWorkType] = useState('Bảo hành');
  const [month, setMonth] = useState('');
  const devices = assets.filter(asset => isDevice(asset.type));
  const due = assets.filter(asset => asset.expiry).sort((a, b) => a.expiry.localeCompare(b.expiry));
  const upcoming = due.filter(asset => remaining(asset, today) >= 0);
  const months = [...new Set(upcoming.map(asset => asset.expiry.slice(0, 7)))];
  const sum = items => items.reduce((total, asset) => total + inventoryQuantity(asset), 0);
  const active = devices.filter(asset => asset.status === 'Đang dùng');
  const inStock = devices.filter(asset => asset.status === 'Sẵn sàng cấp lại');
  const repair = devices.filter(asset => ['Đang sửa', 'Hỏng'].includes(asset.status));
  const warranty = upcoming.filter(asset => isDevice(asset.type) && remaining(asset, today) <= 30);
  const kpis = [
    ['Đang sử dụng', sum(active), 'device', '#tai-san?trang-thai=Đang dùng'],
    ['Trong kho', sum(inStock), 'stock', '#tai-san?trang-thai=Sẵn sàng cấp lại'],
    ['Đang sửa / hỏng', sum(repair), 'settings', '#tai-san?trang-thai=sua-hong'],
    ['Sắp hết bảo hành', sum(warranty), 'clock', '#tai-san?bao-hanh=30']
  ];
  const handovers = devices.flatMap(asset => asset.events.filter(entry => !entry[7]).map(entry => ({
    id: asset.id + ':' + entry[6] + ':' + entry[2], asset, date: entry[0], holder: entry[1], status: entry[2]
  }))).sort((a, b) => b.date.localeCompare(a.date));
  const work = workType === 'Bảo hành'
    ? due.filter(asset => isDevice(asset.type) && remaining(asset, today) <= 30)
      .map(asset => ({ id: asset.id, asset, date: asset.expiry, holder: asset.holder || asset.importedHolder, status: formatDeadline(remaining(asset, today)) }))
    : handovers.filter(item => item.status === (workType === 'Cấp phát' ? 'Đã cấp phát' : 'Đã thu hồi'));
  const quantityInWarehouse = sum(inStock) + stockProducts.reduce((sum,item)=>sum+(Number(item.quantity)||0),0);
  const quantities = [
    ['Tổng thiết bị', sum(devices)], ['Đã cấp phát', sum(devices.filter(asset => asset.events.find(entry => !entry[7])?.[2] === 'Đã cấp phát'))],
    ['Thiết bị và vật tư sẵn sàng', quantityInWarehouse], ['Mặt hàng hết tồn', stockProducts.filter(item => Number(item.quantity) === 0).length]
  ];
  const metricMax = Math.max(1, ...quantities.map(([, value]) => value));
  return h(React.Fragment, null,
    h('nav', { className: 'module-nav panel', 'aria-label': 'Quản lý tài sản IT' },
      h('span', { className: 'tile-icon' }, h(Icon, { name: 'device' })),
      h('div', null, h('strong', null, 'Quản lý tài sản IT'),
        h('div', { className: 'module-links' }, ['Tổng quan', 'Cấp phát / Thu hồi', 'Kho IT', 'Báo cáo'].map((label, index) =>
          h('a', { key: label, href: ['#tong-quan', '#giao-nhan', '#kho-it', '#bao-cao'][index],
            'aria-current': index === 0 ? 'page' : undefined }, label))))),
    h('div', { className: 'workspace-intro' },
      h('h1', null, 'Tổng quan'),
      h('div', { className: 'actions' },
        remind ? h('button', { className: 'button button-outline', onClick: async () => {
          if (!window.confirm('Gửi mã tài sản và số ngày còn lại đến chat Telegram đã cấu hình?')) return;
          try { const response = await remind(); window.alert(response.sent ? 'Đã gửi nhắc hạn.' : 'Không có mốc cần nhắc.'); }
          catch (failure) { window.alert(failure.message); }
        } }, 'Gửi nhắc qua Telegram') : null,
        canEdit ? h('a', { className: 'button primary', href: '#them' }, h(Icon, { name: 'plus' }), 'Thêm tài sản') : null)),
    h('div', { className: 'dashboard-grid' },
      h('div', { className: 'dashboard-main' },
        h('section', null, h('h2', { className: 'dashboard-title' }, 'Tình trạng thiết bị'),
          h('div', { className: 'kpi-grid' }, kpis.map(([label, value, icon, link]) => h('a', { key: label, href: link, className: 'panel kpi' },
            h('div', null, h('span', null, label), h('span', { className: 'tile-icon' }, h(Icon, { name: icon }))),
            h('strong', null, value.toLocaleString('vi-VN')), h('span', { className: 'metric-chip' }, 'thiết bị'))))),
        h('section', null, h('h2', { className: 'dashboard-title' }, 'Cần xử lý'),
          h('div', { className: 'panel dashboard-table' },
            h('div', { className: 'panel-head' }, h('h3', null, workType === 'Bảo hành' ? 'Bảo hành cần rà soát' : 'Giao nhận gần đây'),
              h('select', { className: 'compact-select', value: workType, 'aria-label': 'Loại công việc', onChange: e => setWorkType(e.target.value) },
                ['Cấp phát', 'Thu hồi', 'Bảo hành'].map(option => h('option', { key: option }, option)))),
            h(DataTable, { headings: ['Tên thiết bị', 'Người dùng', 'Phòng ban', 'Tình trạng', 'Thao tác'],
              rows: work.slice(0, 6).map(({ id, asset, holder, status }) => ({ id, cells: [
                h(AssetLink, { asset }), h(PersonChip, { name: holder }), asset.department || '—',
                h(Badge, { tone: status.startsWith('Quá hạn') ? 'red' : 'neutral' }, status),
                h('a', { className: 'button', href: href(asset) }, 'Xem hồ sơ')
              ] })), empty: 'Không có hồ sơ trong nhóm này.' })))),
      h('aside', { className: 'dashboard-side', 'aria-label': 'Bảo trì và kho' },
        h('section', null, h('h2', { className: 'dashboard-title' }, 'Bảo trì thiết bị'),
          h('div', { className: 'panel dashboard-table' },
            h('div', { className: 'panel-head' }, h('h3', null, 'Sắp đến hạn'),
              h('select', { className: 'compact-select', value: month, 'aria-label': 'Tháng đến hạn', onChange: e => setMonth(e.target.value) },
                h('option', { value: '' }, 'Mọi tháng'),
                months.map(value => h('option', { key: value, value }, value.split('-').reverse().join('/'))))),
            h(DataTable, { headings: ['Ngày hạn', 'Loại hạn', 'Thiết bị'],
              rows: upcoming.filter(asset => !month || asset.expiry.startsWith(month)).slice(0, 5).map(asset => ({
                id: asset.id, cells: [date(asset.expiry), asset.deadline || 'Bảo hành', h('a', { className: 'inline-link', href: href(asset) }, asset.name)]
              })), empty: 'Chưa có hạn trong khoảng đã chọn.' }))),
        h('section', { className: 'panel warehouse-chart' },
          h('div', { className: 'panel-head' }, h('h3', null, 'Kho IT'), h('a', { className: 'inline-link', href: '#kho-it' }, 'Mở kho')),
          h('dl', null, quantities.map(([label, value]) => h('div', { key: label },
            h('dt', null, label), h('dd', null, value.toLocaleString('vi-VN')),
            h('progress', { max: metricMax, value, 'aria-label': label }))))))),
    h(InventoryOverview, { assets, linkDepartments: true }));
}

function AssetLink({ asset }) {
  return h('div', { className: 'asset-label' },
    h('span', { className: 'tile-icon asset-icon' }, h(Icon, { name: asset.deadline ? 'asset' : 'device' })),
    h('div', null, h('a', { href: href(asset) }, asset.name), h('small', null, asset.id + (asset.source === 'Excel' ? ' (Excel)' : '')),
      asset.legacyCode ? h('small', null, 'Mã cũ ' + asset.legacyCode) : null));
}

function DataTable({ headings, rows, groups, empty, selectPage, className, keepHeader }) {
  const sections = groups ?? [{ rows }];
  const hasRows = sections.some(section => section.rows.length);
  if (!hasRows && !keepHeader) return h('p', { className: 'empty', role: 'status' }, empty);
  function renderRow(row) {
    return h('tr', { key: row.id, onClick: row.onClick }, row.cells.map((cell, index) =>
      h('td', { key: headings[index] }, cell)));
  }
  const table = h('table', { className },
    groups ? h('colgroup', null, headings.map(label => h('col', { key: label }))) : null,
    h('thead', null, h('tr', null, headings.map(label => h('th', { key: label, scope: 'col' },
      label === 'Chọn' && selectPage ? selectPage : label)))),
    sections.map(section => h('tbody', { key: section.name ?? '' },
      section.name ? h('tr', { className: 'table-group-heading' },
        h('th', { colSpan: headings.length, scope: 'rowgroup' }, section.label || section.name)) : null,
      section.collapsed ? null : section.rows.map(renderRow))),
    !hasRows ? h('tbody', null, h('tr', null, h('td', { className: 'table-empty', colSpan: headings.length, role: 'status' }, empty))) : null
  );
  return className === 'excel-grid' ? table : h('div', { className: 'table-scroll', tabIndex: 0, role: 'region', 'aria-label': 'Bảng dữ liệu' }, table);
}

const fold = value => value.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/đ/g, 'd');

function Filter({ label, value, onChange, options, multiple=false }) {
  const id=React.useId();
  const [open,setOpen]=useState(false),[query,setQuery]=useState(''),[cursor,setCursor]=useState(0);
  const items=[...new Set(options)].filter(option=>option&&fold(String(option)).includes(fold(query.trim()))&&
    (!multiple||!value.includes(option))).slice(0,50);
  const choices=!multiple&&!query?['',...items]:items;
  function pick(option){
    onChange(multiple?[...value,option]:option);setOpen(false);setQuery('');setCursor(0);
  }
  return h('div',{className:'field combobox',onBlur:event=>{
    if(!event.currentTarget.contains(event.relatedTarget)){setOpen(false);setQuery('');}
  }},
    h('label',{htmlFor:id},label),
    multiple&&value.length?h('div',{className:'combobox-chips'},value.map(option=>h('button',{key:option,type:'button',
      className:'metric-chip','aria-label':'Bỏ '+option,onClick:()=>onChange(value.filter(item=>item!==option))},option+' ×'))):null,
    h('input',{id,role:'combobox',type:'text',autoComplete:'off',value:open?query:multiple?'':value||'',
      placeholder:'Tất cả','aria-autocomplete':'list','aria-expanded':open,'aria-controls':id+'-list',
      'aria-activedescendant':open&&choices.length?id+'-'+cursor:undefined,
      onFocus:()=>{setOpen(true);setQuery('');setCursor(0);},onChange:e=>{setQuery(e.target.value);setOpen(true);setCursor(0);},
      onKeyDown:e=>{
        if(e.key==='Escape'){setOpen(false);setQuery('');return;}
        if(e.key==='ArrowDown'||e.key==='ArrowUp'){
          e.preventDefault();setOpen(true);setCursor(current=>Math.max(0,Math.min(choices.length-1,current+(e.key==='ArrowDown'?1:-1))));
        }else if(e.key==='Enter'&&open){
          e.preventDefault();if(choices[cursor]!==undefined)pick(choices[cursor]);
        }
      }}),
    open?h('ul',{id:id+'-list',role:'listbox',className:'panel combobox-list'},
      choices.length?choices.map((option,index)=>h('li',{id:id+'-'+index,key:option,role:'option','aria-selected':index===cursor,
        onPointerDown:e=>e.preventDefault(),onClick:()=>pick(option)},option||'Tất cả')):
        h('li',{role:'presentation'},'Không có gợi ý')):null);
}

function warranty(asset, today) {
  if (asset.deadline) return 'Không áp dụng';
  if (!asset.expiry) return 'Chưa xác định';
  return remaining(asset, today) < 0 ? 'Hết hạn' : remaining(asset, today) <= 30 ? 'Sắp hết hạn' : 'Còn hạn';
}

const inventoryMemory = {};
const assetSearch = asset => [asset.name, asset.id, asset.legacyCode, asset.ip, asset.note, asset.serial,
  asset.model, asset.brand, asset.specs?.hostname, asset.holder, asset.owner].join(' ');

function storeFile(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportCsv(rows) {
  const safe = value => {
    const text = String(value ?? '');
    return '"' + (/^[\s]*[=+@-]/.test(text) ? "'" : '') + text.replace(/"/g, '""') + '"';
  };
  const csv = '\uFEFF' + rows.map(row => row.map(safe).join(',')).join('\r\n');
  storeFile(new Blob([csv], { type: 'text/csv;charset=utf-8' }), 'tai-san.csv');
}

function exportDeviceSheet(assets) {
  let index = 0;
  const rows = [['Phòng ban', ...deviceHeadings], ...inventoryGroups(assets).flatMap(([name, items]) =>
    items.map(asset => [name, ...deviceCells(asset, index++)]))];
  exportWorkbook(rows,'tai-san-it');
}

function exportWorkbook(rows,filename) {
  const escapeXml = value => String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const data = rows.map(row => '<Row>' + row.map(value =>
    '<Cell><Data ss:Type="' + (typeof value === 'number' && Number.isFinite(value) ? 'Number' : 'String') + '">' +
    escapeXml(value) + '</Data></Cell>').join('') + '</Row>').join('');
  const workbook = '<?xml version="1.0" encoding="UTF-8"?><?mso-application progid="Excel.Sheet"?>' +
    '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">' +
    '<Worksheet ss:Name="Danh sách"><Table>' + data + '</Table></Worksheet></Workbook>';
  storeFile(new Blob([workbook], { type: 'application/xml' }), filename+'.xml');
}

function Inventory({ assets, today, mutate, locations, catalog, downloadPdf, initialQuery, initialStatus, initialMissing,
  initialDepartment, initialHolder, warrantyWindow, people, warehouse, role, warehouseV2 }) {
  const [query, setQuery] = useState(initialQuery ?? inventoryMemory.query ?? '');
  const [type, setType] = useState(initialQuery === undefined ? inventoryMemory.type || '' : '');
  const [department, setDepartment] = useState(initialDepartment || (initialQuery === undefined ? inventoryMemory.department || '' : ''));
  const [status, setStatus] = useState(initialStatus === 'sua-hong' ? 'Đang sửa / hỏng' : initialStatus || (initialQuery === undefined ? inventoryMemory.status || '' : ''));
  const [dueOnly, setDueOnly] = useState(warrantyWindow);
  const [holder, setHolder] = useState(initialHolder||'');
  const [missing, setMissing] = useState(initialMissing);
  const [coverage, setCoverage] = useState(initialQuery === undefined ? inventoryMemory.coverage || '' : '');
  const [archived, setArchived] = useState(false);
  const [locationId, setLocationId] = useState(initialQuery === undefined ? inventoryMemory.locationId || '' : '');
  const [os, setOs] = useState(initialQuery === undefined ? inventoryMemory.os || '' : '');
  const [supplier, setSupplier] = useState(initialQuery === undefined ? inventoryMemory.supplier || '' : '');
  const [ram, setRam] = useState(initialQuery === undefined ? inventoryMemory.ram || '' : '');
  const [preset, setPreset] = useState('');
  const [saved, setSaved] = useState(() => {
    try { return JSON.parse(localStorage.getItem('it-inventory-filters') || '[]'); } catch { return []; }
  });
  const [hidden, setHidden] = useState([]);
  const [selected, setSelected] = useState([]);
  const [bulk, setBulk] = useState('');
  const [bulkLocation, setBulkLocation] = useState('');
  const [showSpecs, setShowSpecs] = useState(false);
  const [excelView, setExcelView] = useState(() => !warehouse && assets.some(asset => asset.excelOrder));
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');
  const filters = { query, type, department, status, coverage, locationId, os, supplier, ram };
  Object.assign(inventoryMemory, filters);
  function applyFilters(values) {
    setQuery(values.query || ''); setType(values.type || ''); setDepartment(values.department || '');
    setStatus(values.status || ''); setCoverage(values.coverage || ''); setLocationId(values.locationId || '');
    setOs(values.os || ''); setSupplier(values.supplier || ''); setRam(values.ram || ''); setPage(1); setSelected([]);
  }
  function saveFilter() {
    const name = preset.trim();
    if (!name) return;
    const next = [...saved.filter(item => item.name !== name), { name, filters }];
    try { localStorage.setItem('it-inventory-filters', JSON.stringify(next)); setSaved(next); setPreset(''); }
    catch { setError('Không lưu được bộ lọc trên trình duyệt này.'); }
  }
  async function bulkSave(values) {
    if (bulk === 'labels') await downloadPdf(selected, values.layout);
    else await mutate('/api/assets/bulk', 'POST', { ...values, ids: selected, action: bulk,
      locationId: bulkLocation ? Number(bulkLocation) : null });
    setBulk(''); setSelected([]);
  }
  async function remove(asset) {
    if (!window.confirm((canReturnDevice(asset) ? 'Thu hồi và lưu trữ ' : 'Lưu trữ ') + asset.name + '? Lịch sử giao nhận sẽ được giữ lại.')) return;
    setError('');
    try { await mutate(archivePath(asset), 'DELETE'); }
    catch (failure) { setError(failure.message); }
  }
  const editActions = asset => h('div', { className: 'row-actions' },
    canReturnDevice(asset) ? h('a', { className: 'text-button', href: transferHref(asset) }, 'Thu hồi') : null,
    h('a', { className: 'text-button', href: '#sua/' + asset.id, 'aria-label': 'Sửa ' + asset.name }, 'Sửa'),
    role === 'admin' ? h('button', { className: 'text-button danger', onClick: () => remove(asset),
      'aria-label': 'Xóa ' + asset.name }, 'Xóa') : null,
    role==='admin'&&warehouseV2?h('a',{className:'text-button danger',href:'#cai-dat?don='+encodeURIComponent(asset.id)},'Xóa vĩnh viễn'):null);
  const coverageFor = asset => warranty(asset, today);
  const selectedLocation = locations.find(node => String(node.id) === locationId);
  const matching = assets.filter(asset =>
    asset.archived === archived &&
    (!missing || (isDevice(asset.type) && (!asset.location || !asset.ip || !asset.serial))) &&
    (!selectedLocation || asset.locationId === selectedLocation.id ||
      asset.locationAncestors?.includes(selectedLocation.id) || (!asset.locationId &&
        (fold(asset.location || '') === fold(selectedLocation.path) || fold(asset.location || '').startsWith(fold(selectedLocation.path) + ' / ')))) &&
    fold(assetSearch(asset)).includes(fold(query.trim())) &&
    (!os || asset.specs?.os === os) && (!supplier || asset.supplier === supplier) &&
    (!ram || (typeof asset.specs?.ram === 'number' && asset.specs.ram < Number(ram))) &&
    (!department || asset.department === department || (department === 'Chưa phân phòng' && !asset.department)) &&
    (!holder || (asset.holder || (!asset.returnedDate && asset.importedHolder)) === holder) &&
    (!status || asset.status === status || (status === 'Đang sửa / hỏng' && ['Đang sửa', 'Hỏng'].includes(asset.status))) &&
    (!dueOnly || (isDevice(asset.type) && remaining(asset, today) >= 0 && remaining(asset, today) <= 30)) &&
    (!coverage || coverageFor(asset) === coverage));
  const options = key => [...new Set(assets.map(asset => asset[key]).filter(Boolean))];
  const featured = ['Máy tính', 'Laptop', 'Monitor', 'Scanner', 'Máy in'].filter(name => catalog.some(item => item.name === name));
  const other = 'Thiết bị khác';
  const ofType = (asset, name) => name === other ? !featured.includes(asset.type) : asset.type === name;
  const filtered = type ? matching.filter(asset => ofType(asset,type)) : matching;
  const pageCount = Math.max(1, Math.ceil(filtered.length / 50));
  const currentPage = Math.min(page, pageCount);
  const shown = filtered.slice((currentPage - 1) * 50, currentPage * 50);
  const change = setter => value => { setter(value); setPage(1); setSelected([]); };
  const reset = () => { setMissing(false); setDueOnly(false); setHolder(''); applyFilters({}); };
  const groupNames = catalog.map(item => item.name);
  const pageEligible = shown.filter(asset => !asset.archived).map(asset => asset.id);
  const allChecked = pageEligible.length && pageEligible.every(id => selected.includes(id));
  const columns = [
    ['Tài sản', asset => h(AssetLink, { asset })],
    ['Loại', asset => asset.type], ['Trạng thái', asset => h(Badge, { tone: statusClass(asset.status) }, asset.status)],
    ['Vị trí', asset => asset.location || '—'], ['Người đang sử dụng', asset => asset.holder || (!asset.returnedDate && asset.importedHolder) || '—'],
    ['Phòng ban người dùng', asset => asset.holderDepartment || '—'],
    ['Ngày nhận', asset => date(asset.receivedDate)], ['Ngày trả', asset => date(asset.returnedDate)],
    ['IP', asset => h('span', { className: 'multiline' }, asset.ip || '—')], ['Serial', asset => asset.serial || '—'],
    ['Thông tin', asset => asset.diskWarning ? h(Badge, { tone: 'red' }, 'Ổ C: dưới 10%') :
      !asset.location || !asset.ip || !asset.serial ? h(Badge, { tone: 'orange' }, 'Thiếu thông tin') : '—']
  ];
  if (showSpecs && type) columns.push(...(catalog.find(item => item.name === type)?.fields || []).map(item =>
    [item.label, asset => specDisplay(asset.specs?.[item.key])]));
  const visibleColumns = columns.filter(([label], index) => index === 0 || !hidden.includes(label));
  const setChecked = (id, checked) => setSelected(current => checked ?
    [...new Set([...current, id])].slice(0,250) : current.filter(item => item !== id));
  return h(React.Fragment, null,
    h(Header, { title: warehouse?'Kho IT':'Tài sản', subtitle: warehouse?
      assets.filter(asset=>asset.status==='Sẵn sàng cấp lại').length+' sẵn sàng cấp · '+assets.filter(asset=>asset.status!=='Sẵn sàng cấp lại').length+' đang sửa hoặc hỏng':
      assets.filter(asset => !asset.archived).length.toLocaleString('vi-VN') + ' tài sản đã đăng ký',
      action: h('div', { className: 'actions' }, excelView ?
        h('button', { className: 'button', onClick: () => exportDeviceSheet(filtered.filter(asset => !asset.archived)) }, 'Xuất Excel') :
        h('button', { className: 'button', onClick: () => exportCsv([
        ['Mã', 'Mã cũ', 'Tên', 'Loại', 'Trạng thái', 'Vị trí', 'Người dùng', 'IP', 'Serial'],
        ...filtered.map(asset => [asset.id, asset.legacyCode, asset.name, asset.type, asset.status, asset.location, asset.holder, asset.ip, asset.serial])
      ]) }, 'Xuất CSV'), role !== 'viewer' ? h('a', { className: 'button', href: '#nhap' }, 'Nhập Excel') : null,
        role !== 'viewer' ? h('a', { className: 'button primary', href: '#them' }, 'Thêm tài sản') : null) }),
    h(SummaryStrip,{entries:[...options('type').map(label=>[label,assets.filter(asset=>!asset.archived&&asset.type===label)
      .reduce((total,asset)=>total+inventoryQuantity(asset),0),()=>change(setType)(type===label?'':label)]),
      ...options('status').map(label=>[label,assets.filter(asset=>!asset.archived&&asset.status===label)
        .reduce((total,asset)=>total+inventoryQuantity(asset),0),()=>change(setStatus)(status===label?'':label)])]}),
    !warehouse ? h('div', { className: 'segments inventory-tabs', 'aria-label': 'Kiểu hiển thị tài sản' },
      h('button', { type: 'button', 'aria-pressed': excelView, onClick: () => setExcelView(true) }, 'Theo phòng ban'),
      h('button', { type: 'button', 'aria-pressed': !excelView, onClick: () => setExcelView(false) }, 'Danh sách quản lý')) : null,
    excelView ? h(React.Fragment, null, h(ErrorMessage, { error }),
      h('div', { className: 'panel inventory-toolbar' },
        field('quick-find', 'Tìm nhanh', { type: 'search', value: query, placeholder: 'Tên, mã, IP, serial…', onChange: event => change(setQuery)(event.target.value) }),
        h(Filter, { label: 'Loại', value: type, onChange: change(setType), options: options('type') }),
        h(Filter, { label: 'Trạng thái', value: status, onChange: change(setStatus), options: [...options('status'), 'Đang sửa / hỏng'] }),
        h(Filter, { label: 'Người sử dụng', value: holder, onChange: change(setHolder), options: [...new Set(assets
          .map(asset => asset.holder || (!asset.returnedDate && asset.importedHolder)).filter(Boolean))].sort() }),
        h(Filter, { label: 'Phòng ban', value: department, onChange: change(setDepartment),
          options: [...new Set(assets.map(asset => asset.department || 'Chưa phân phòng'))] }),
        h('button', { className: 'button', onClick: reset }, 'Xóa bộ lọc')),
      dueOnly ? h('button', { className: 'button inventory-filter-chip', onClick: () => setDueOnly(false) }, 'Sắp hết bảo hành ×') : null,
      h(ExcelInventory, { assets: filtered.filter(asset => !asset.archived), actions: role !== 'viewer' ? editActions : null })) : null,
    h('div', { hidden: excelView },
    h('div', { className: 'segments inventory-tabs', 'aria-label': 'Nhóm tài sản' },
      ['', ...featured, other].map(item => h('button', { key: item, type: 'button', 'aria-pressed': item === type, onClick: () => change(setType)(item) },
        item === 'Máy tính' ? 'PC' : item || 'Tất cả', h('span', null, item ? matching.filter(asset => ofType(asset,item)).length : matching.length))),
      h('button', { type: 'button', disabled: !type || type === other, 'aria-pressed': showSpecs, onClick: () => setShowSpecs(!showSpecs) }, 'Thông số chuyên biệt')),
    h('section', { className: 'panel inventory-panel' },
      h('div', { className: 'filters' },
        h('label', { className: 'field search' }, 'Tìm kiếm', h('span', { className: 'search-input' }, h(Icon, { name: 'search' }),
          h('input', { type: 'search', value: query, onChange: e => change(setQuery)(e.target.value), placeholder: 'Tên, mã mới, mã cũ hoặc IP' }))),
        h(Filter, { label: 'Loại tài sản', value: type, onChange: change(setType), options: [...new Set([...groupNames, other])] }),
        h(Filter, { label: 'Phòng ban', value: department, onChange: change(setDepartment), options: options('department') }),
        h(Filter,{label:'Người sử dụng',value:holder,onChange:change(setHolder),options:[...new Set(assets.map(currentHolder).filter(Boolean))]}),
        h(Filter, { label: 'Trạng thái', value: status, onChange: change(setStatus), options: options('status') }),
        h(Filter, { label: 'Bảo hành', value: coverage, onChange: change(setCoverage), options: [...new Set(assets.map(coverageFor))] }),
        h(LocationSelect, { label: 'Vị trí (gồm cấp con)', nodes: locations, value: locationId, onChange: change(setLocationId), empty: 'Tất cả vị trí' }),
        h(Filter, { label: 'Hệ điều hành', value: os, onChange: change(setOs), options: [...new Set(assets.map(item => item.specs?.os).filter(Boolean))] }),
        h(Filter, { label: 'Nhà cung cấp', value: supplier, onChange: change(setSupplier), options: options('supplier') }),
        field('ram', 'RAM nhỏ hơn (GB)', { type: 'number', min: 0, value: ram, onChange: event => change(setRam)(event.target.value) })),
      h('div', { className: 'panel-head inventory-presets' },
        h('div', { className: 'actions' }, field('preset', 'Tên bộ lọc', { value: preset, maxLength: 50, onChange: event => setPreset(event.target.value) }),
          h('button', { className: 'button', disabled: !preset.trim(), onClick: saveFilter }, 'Lưu bộ lọc')),
        saved.length ? h(Filter, { label: 'Bộ lọc đã lưu', value: '', options: saved.map(item => item.name),
          onChange: name => { const item = saved.find(candidate => candidate.name === name); if (item) applyFilters(item.filters); } }) : null,
        h('details', null, h('summary', null, 'Ẩn / hiện cột'),
          columns.slice(1).map(([label]) => h('label', { key: label, className: 'check column-option' },
            h('input', { type: 'checkbox', checked: !hidden.includes(label), onChange: e =>
              setHidden(current => e.target.checked ? current.filter(item => item !== label) : [...current, label]) }), label)))),
      h('div', { className: 'results' }, h('span', { role: 'status' }, filtered.length + ' hồ sơ'),
        h('label', { className: 'check' }, h('input', { type: 'checkbox', checked: archived, onChange: e => { setArchived(e.target.checked); reset(); } }), 'Đã lưu trữ'),
        type ? h('button', { className: 'filter-chip', onClick: () => change(setType)(''), 'aria-label': 'Bỏ lọc loại ' + type }, type + ' ×') : null,
        selectedLocation ? h('button', { className: 'filter-chip', onClick: () => change(setLocationId)(''), 'aria-label': 'Bỏ lọc vị trí' }, selectedLocation.name + ' ×') : null,
        missing ? h(Badge, { tone: 'orange' }, 'Thiếu thông tin') : null,
        (missing || Object.values(filters).some(Boolean)) ? h('button', { className: 'text-button', onClick: reset }, 'Xóa bộ lọc') : null),
      role!=='viewer'&&selected.length ? h('div', { className: 'panel-head bulk-bar' }, h('strong', null, 'Đã chọn ' + selected.length + ' tài sản'),
        h('div', { className: 'actions' }, [['status', 'Đổi trạng thái'], ['location', 'Đổi vị trí'], ['assign', 'Cấp phát'], ['labels', 'In tem QR'], ['archive', 'Xóa']]
          .filter(([key])=>key!=='archive'||role==='admin')
          .map(([key, title]) => h('button', { key, className: 'button', onClick: () => { setBulkLocation(''); setBulk(key); } }, title)))) : null,
      bulk ? h(ModuleForm, { key: bulk, title: 'Thao tác với ' + selected.length + ' tài sản', onSave: bulkSave, onCancel: () => setBulk('') },
        bulk === 'archive' ? h('p', null, 'Xác nhận chuyển các tài sản đã chọn vào kho lưu trữ.') : null,
        bulk === 'status' ? h('label', { className: 'field' }, 'Trạng thái', h('select', { name: 'status' }, statuses.map(option => h('option', { key: option }, option)))) : null,
        bulk === 'location' ? h(LocationSelect, { label: 'Vị trí mới', nodes: locations, value: bulkLocation, onChange: setBulkLocation, empty: 'Bỏ gán vị trí' }) : null,
        bulk === 'assign' ? h('div', { className: 'form-grid' },
          field('holder', 'Người nhận', { required: true, list: 'bulk-people' }),
          h('datalist', { id: 'bulk-people' }, people.map(name => h('option', { key: name, value: name }))),
          field('date', 'Ngày giao', { type: 'date', required: true, defaultValue: today }),
          field('accessories', 'Phụ kiện'), field('note', 'Ghi chú'),
          h('label', { className: 'field' }, 'Tình trạng', h('select', { name: 'condition' }, ['Hoạt động tốt', 'Đã qua sử dụng'].map(item => h('option', { key: item }, item))))) : null,
        bulk === 'labels' ? h('label', { className: 'field' }, 'Khổ tem', h('select', { name: 'layout' },
          [['a4', 'A4 3×8'], ['a4-dense', 'A4 5×13'], ['single', 'Tem 50×30 mm']].map(([key, label]) => h('option', { key, value: key }, label)))) : null) : null,
      h(ErrorMessage, { error }),
      h(DataTable, { headings: ['Chọn', ...visibleColumns.map(([label]) => label), 'Thao tác'],
        selectPage: pageEligible.length ? h('label', { className: 'check' }, h('input', { type: 'checkbox', checked: !!allChecked, 'aria-label': 'Chọn tài sản trên trang này',
          onChange: e => { const checked = e.target.checked; setSelected(current => checked ? [...new Set([...current, ...pageEligible])].slice(0,250) :
            current.filter(id => !pageEligible.includes(id))); } })) : null,
        rows: shown.map(asset => ({
        id: asset.id, cells: [asset.archived ? '—' : h('input', { type: 'checkbox', 'aria-label': 'Chọn ' + asset.id, checked: selected.includes(asset.id),
          onChange: e => setChecked(asset.id, e.target.checked) }), ...visibleColumns.map(([, render]) => render(asset)),
          asset.archived || role === 'viewer' ? '—' : editActions(asset)]
      })), empty: 'Không tìm thấy hồ sơ phù hợp.' }),
      filtered.length ? h('div', { className: 'panel-head pagination' },
        h('span', null, 'Hiển thị ' + ((currentPage - 1) * 50 + 1) + '–' + Math.min(currentPage * 50, filtered.length) + ' trên ' + filtered.length),
        h('div', { className: 'actions' },
          h('button', { className: 'button', disabled: currentPage <= 1, onClick: () => setPage(currentPage - 1) }, 'Trang trước'),
          h('button', { className: 'button primary', disabled: currentPage >= pageCount, onClick: () => setPage(currentPage + 1) }, 'Trang sau'))) : null
    ))
  );
}

function Facts({ items }) {
  return h('dl', { className: 'facts' }, items.map(([label, value]) =>
    h('div', { key: label }, h('dt', null, label), h('dd', null, value || '—'))));
}

function Detail({ asset, today, mutate, people, catalog, downloadPdf, role, openTransfer }) {
  const [dialog, setDialog] = useState(() => openTransfer && role !== 'viewer' && asset && !asset.archived &&
    isDevice(asset.type) && (canReturnDevice(asset) || !statuses.slice(2).includes(asset.status)) ? 'transfer' : '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState('info');
  const status = asset?.status;
  const events = asset?.events || [];
  const latest = events.find(entry => !entry[7]);
  const assigned = asset ? canReturnDevice(asset) : false;
  const device = !asset?.deadline;
  const holder = device ? (assigned ? currentHolder(asset) : 'Chưa cấp phát') : asset?.holder;
  useEffect(() => {
    if (dialog) document.querySelector('dialog').showModal();
  }, [dialog]);
  if (!asset) return h(Header, { title: 'Hồ sơ không tồn tại', action: h('a', { className: 'button', href: '#tai-san' }, 'Về danh mục') });
  const relevantFacts = device
    ? [['Số lượng', inventoryQuantity(asset)], ['Hãng', asset.brand], ['Model', asset.model], ['Serial', asset.serial], ['Địa chỉ IP', asset.ip],
      ['MAC', asset.mac], ['Vị trí', asset.location], ['Người sở hữu', asset.owner], ['Ngày cấp', date(asset.assignedDate)],
      ['Ngày mua', date(asset.purchase)], ['Giá mua', asset.purchasePrice ? Number(asset.purchasePrice).toLocaleString('vi-VN') + ' ₫' : ''],
      ['Số năm khấu hao', asset.depreciationYears],
      ['Số tháng bảo hành', asset.months], ['Nhà cung cấp', asset.supplier]]
    : asset.type === 'Tài khoản' ? [['Dịch vụ', asset.service], ['Tên tài khoản', asset.username]] : [];
  const assetApi = '/api/assets/' + asset.id;
  function openDialog(value) { setError(''); setDialog(value); }
  async function save(event) {
    event.preventDefault();
    const payload = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true); setError('');
    try {
      if (dialog === 'delete') {
        await mutate(archivePath(asset), 'DELETE');
        location.hash = '#tai-san';
      } else {
        await mutate(assetApi + '/handover', 'POST', { ...payload, operation: assigned ? 'return' : 'assign' });
        if (openTransfer) location.hash = assigned ? '#kho-it' : href(asset);
      }
      setDialog('');
    } catch (failure) {
      setError(failure.message);
    } finally { setBusy(false); }
  }
  return h(React.Fragment, null,
    h('a', { className: 'breadcrumb', href: '#tai-san' }, 'Danh mục tài sản'), h(Header, {
      title: asset.name, subtitle: asset.id + ' · ' + asset.type + (asset.archived ? ' · Đã lưu trữ' : ''),
      action: !asset.archived && role !== 'viewer' ? h('div', { className: 'actions' },
        role === 'admin' ? h('button', { className: 'button danger', onClick: () => openDialog('delete') },
          assigned ? 'Thu hồi và lưu trữ' : 'Xóa') : null,
        h('a', { className: 'button', href: '#sua/' + asset.id }, 'Sửa hồ sơ'),
        device && (assigned || !statuses.slice(2).includes(status)) ?
          h('button', { className: 'button primary', onClick: () => openDialog('transfer') }, assigned ? 'Thu hồi thiết bị' : 'Cấp phát thiết bị') : null) : null
    }),
    h('div', { className: 'segments inventory-tabs', 'aria-label': 'Nội dung hồ sơ' },
      [['info', 'Thông tin'], ['timeline', 'Lịch sử'], ...(device ? [['handover', 'Cấp phát']] : []),
       ['warranty', 'Bảo hành'], ['incidents', 'Sự cố'], ['documents', 'Tài liệu và ảnh']]
        .map(([key, label]) => h('button', { key, 'aria-pressed': tab === key, onClick: () => setTab(key) }, label))),
    h('div', { className: 'detail-grid' },
      tab === 'info' ?
      h('section', { className: 'panel' }, h('div', { className: 'panel-head' }, h('h2', null, 'Thông tin hồ sơ'), h(Badge, { tone: statusClass(status) }, status)),
        h(Facts, { items: [['Mã chính', asset.id], ['Mã cũ', asset.legacyCode], ['Phòng ban', asset.department],
          [device ? 'Người đang giữ' : 'Người phụ trách', holder], ...relevantFacts, ['Ghi chú', asset.note],
          ...(catalog.find(item => item.name === asset.type)?.fields || []).map(item =>
            [item.label, specDisplay(asset.specs?.[item.key])])] })) :
      tab === 'warranty' ? h('section', { className: 'panel form-panel' }, h('h2', null, asset.deadline || 'Bảo hành'),
        h(Facts, { items: [['Nhà cung cấp', asset.supplier], ['Ngày mua', date(asset.purchase)],
          ['Số tháng bảo hành', asset.months], ['Ngày hết hạn', date(asset.expiry)]] }),
        h('div', null, h('a', { className: 'button', href: '#vong-doi' }, 'Mở Bảo hành / Vòng đời'))) :
      tab === 'handover' ? null : h(AssetExtras, { key: tab, asset, tab, mutate,role }),
      h('section', { className: 'panel' }, h('div', { className: 'panel-head' }, h('h2', null, asset.deadline || 'Bảo hành')),
        h('div', { className: 'deadline' }, asset.expiry ? h(React.Fragment, null, h('strong', null, date(asset.expiry)),
          h(Badge, { tone: deadlineClass(remaining(asset, today)) }, formatDeadline(remaining(asset, today)))) :
          h(Badge, null, 'Chưa xác định')),
        device && !asset.archived ? h('div', { className: 'qr' }, h('img', { src: assetApi + '/qr', alt: 'Mã QR mở hồ sơ ' + asset.id, width: 132, height: 132 }),
          h('span', null, 'Quét để mở hồ sơ'),
          h('button', { className: 'button', onClick: async () => {
            try { await downloadPdf([asset.id], 'single'); } catch (failure) { setError(failure.message); }
          } }, 'In tem QR')) : null)),
    !dialog ? h(ErrorMessage, { error }) : null,
    device && tab === 'handover' ? h('section', { className: 'panel history' }, h('div', { className: 'panel-head' }, h('h2', null, 'Lịch sử giao nhận')),
      h(DataTable, { headings: ['Ngày', 'Nhân viên', 'Thao tác', 'Tình trạng', 'Phụ kiện', 'Ghi chú', 'Biên bản'], rows: events.map(entry => ({
        id: entry[6] + entry[2], cells: [date(entry[0]), entry[1], entry[7] ? entry[2] + ' · Đã hủy' : entry[2], entry[5] || '—', entry[3] || '—', entry[4] || '—',
          h('a', { className: 'button', href: assetApi + '/handover/' + entry[6] + '/pdf', download: '' }, 'Tải PDF')]
      })), empty: 'Thiết bị chưa có lượt giao nhận.' })) : null,
    dialog ? h('dialog', { 'aria-labelledby': 'dialog-title', onCancel: e => { if (busy) e.preventDefault(); else setDialog(''); } },
      h('form', { onSubmit: save },
        h('h2', { id: 'dialog-title' }, dialog === 'delete' ? (assigned ? 'Thu hồi và lưu trữ' : 'Xóa tài sản') : assigned ? 'Thu hồi thiết bị' : 'Cấp phát thiết bị'),
        h('p', null, asset.name + (assigned ? ' · ' + holder : '')),
        dialog === 'delete' ? h('p', null, 'Hồ sơ sẽ được lưu trữ và ẩn khỏi danh mục chính. Lịch sử giao nhận được giữ lại.') :
          h(React.Fragment, null,
        assigned ? null : h(React.Fragment, null,
          field('holder', 'Nhân viên nhận', { required: true, maxLength: 200, list: 'known-people' }),
          h('datalist', { id: 'known-people' }, people.map(name => h('option', { key: name, value: name })))),
        h('label', { className: 'field' }, assigned ? 'Ngày trả' : 'Ngày giao', h('input', { type: 'date', name: 'date', defaultValue: today, required: true, max: today, min: latest?.[0] })),
        h('label', { className: 'field' }, 'Tình trạng', h('select', { name: 'condition' },
          (assigned ? ['Sẵn sàng cấp lại', 'Đang sửa', 'Hỏng'] : ['Hoạt động tốt', 'Đã qua sử dụng']).map(option => h('option', { key: option }, option)))),
        h('label', { className: 'field' }, 'Phụ kiện', h('input', { name: 'accessories', placeholder: 'Ví dụ: sạc, chuột' })),
        h('label', { className: 'field' }, 'Ghi chú', h('textarea', { name: 'note', rows: 2 }))),
        h(ErrorMessage, { error }),
        h('div', { className: 'dialog-actions' }, h('button', { type: 'button', disabled: busy, className: 'button', onClick: () => setDialog('') }, 'Hủy'),
          h('button', { className: 'button primary', disabled: busy }, busy ? 'Đang lưu…' : 'Xác nhận')))) : null
  );
}

function AssetExtras({ asset, tab, mutate,role }) {
  const base = '/api/assets/' + asset.id;
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [incident, setIncident] = useState(null);
  async function refresh() {
    try { setData(await requestJson(base + '/extras')); setError(''); }
    catch (failure) { setError(failure.message); }
  }
  useEffect(() => { refresh(); }, [asset.id]);
  if (!data) return h('section', { className: 'panel form-panel' }, error ? h(ErrorMessage, { error }) : 'Đang tải…');
  if (tab === 'timeline') {
    const values = raw => {
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed.asset ? { ...parsed.asset, archived: parsed.archived } : parsed;
    };
    const actionTitle = { insert: 'Thêm', update: 'Cập nhật', delete: 'Xóa' };
    return h('section', { className: 'panel form-panel' }, h('h2', null, 'Lịch sử thay đổi'),
      data.timeline.length ? h('ol', { className: 'timeline' }, data.timeline.map(item => {
        const before = values(item.old_data), after = values(item.new_data);
        const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(key =>
          JSON.stringify(before[key]) !== JSON.stringify(after[key]));
        const display = value => typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value ?? '—');
        return h('li', { key: item.id }, h('details', null,
          h('summary', null, actionTitle[item.action] + ' · ' + item.actor + ' · ' +
            new Date(item.created_at.replace(' ', 'T') + 'Z').toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })),
          h('dl', null, changed.map(key => h(React.Fragment, { key }, h('dt', null, key),
            h('dd', null, display(before[key]) + ' → ' + display(after[key])))))));
      })) : h('p', null, 'Chưa có thay đổi nào được ghi nhận.'));
  }
  const docs = tab === 'documents';
  return h('section', { className: 'panel form-panel' }, h('h2', null, docs ? 'Tài liệu và ảnh' : 'Sự cố'),
    h(ErrorMessage, { error }),
    docs ? h(React.Fragment, null,
      !asset.archived&&role!=='viewer' ? h('form', { className: 'actions', onSubmit: async event => {
        event.preventDefault();
        const form = event.currentTarget;
        try { await mutate(base + '/documents', 'POST', new FormData(form)); form.reset(); await refresh(); }
        catch (failure) { setError(failure.message); }
      } }, field('file', 'Ảnh hoặc PDF', { type: 'file', accept: '.jpg,.jpeg,.png,.pdf', required: true }), h('button', { className: 'button' }, 'Tải lên')) : null,
      h('ul', null, data.documents.map(doc => h('li', { key: doc.id, className: 'row-actions' },
        h('a', { className: 'text-button', href: base + '/documents/' + doc.id, download: '' }, doc.name),
        !asset.archived&&role==='admin' ? h('button', { className: 'text-button danger', onClick: async () => {
          if (!window.confirm('Xóa tài liệu ' + doc.name + '?')) return;
          try { await mutate(base + '/documents/' + doc.id, 'DELETE'); await refresh(); } catch (failure) { setError(failure.message); }
        } }, 'Xóa') : null)))) :
      h(React.Fragment, null, !asset.archived&&role!=='viewer' ? h('div', null,
        h('button', { className: 'button', onClick: () => setIncident({}) }, 'Thêm sự cố')) : null,
      incident ? h(ModuleForm, { key: incident.id || 'new', title: incident.id ? 'Sửa sự cố' : 'Thêm sự cố', onCancel: () => setIncident(null),
        onSave: async values => { await mutate(base + '/incidents' + (incident.id ? '/' + incident.id : ''), incident.id ? 'PUT' : 'POST', values);
          setIncident(null); await refresh(); } },
        field('title', 'Tên sự cố', { required: true, defaultValue: incident.title }),
        field('description', 'Mô tả', { defaultValue: incident.description }),
        h('label', { className: 'field' }, 'Trạng thái', h('select', { name: 'status', defaultValue: incident.status },
          ['Đang xử lý', 'Đã xử lý'].map(value => h('option', { key: value }, value))))) : null,
      h('ul', null, data.incidents.map(item => h('li', { key: item.id, className: 'row-actions' },
        h('strong', null, item.title), h(Badge, null, item.status), h('span', null, item.description),
        !asset.archived&&role!=='viewer' ? h('button', { className: 'text-button', onClick: () => setIncident(item) }, 'Sửa') : null)))));
}

function ErrorMessage({ error }) {
  return error ? h('p', { role: 'alert', className: 'error' }, error) : null;
}

function field(name, label, props = {}) {
  return h('label', { className: 'field', key: name }, label, h('input', { name, ...props }));
}

async function requestJson(path, options) {
  let response;
  try {
    response = await fetch(path, options);
  } catch {
    throw new Error('Mất kết nối. Kiểm tra danh mục trước khi thử lại thao tác lưu.');
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(body.error || 'Máy chủ chưa xác nhận thao tác. Hãy kiểm tra lại.');
    error.status = response.status;
    throw error;
  }
  return body;
}

function Login({ auth, submit }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const setup = auth.needsSetup;
  async function authenticate(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true); setError('');
    try {
      await submit(setup ? '/api/setup' : '/api/login', {
        username: form.get('username'), password: form.get('password'), demo: form.has('demo')
      });
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  return h('main', { className: 'auth-layout' }, h('section', { className: 'panel auth-card' },
    h('img', { className: 'login-logo', src: './icon-192.png', alt: 'IT Support Demo' }),
    h('h1', null, setup ? 'Thiết lập tài khoản' : 'Đăng nhập'),
    h('p', null, setup ? 'Tạo mật khẩu cho tài khoản quản trị cục bộ.' : 'Truy cập danh mục IT Support Demo.'),
    h('form', { onSubmit: authenticate },
      field('username', 'Tài khoản', { autoComplete: 'username', defaultValue: 'admin', readOnly: setup, required: true }),
      field('password', 'Mật khẩu', { type: 'password', autoComplete: setup ? 'new-password' : 'current-password',
        required: true, minLength: setup ? 12 : undefined, maxLength: 128 }),
      setup ? h('label', { className: 'check' }, h('input', { name: 'demo', type: 'checkbox', defaultChecked: true }), 'Nạp dữ liệu giả để kiểm thử') : null,
      h(ErrorMessage, { error }),
      h('button', { className: 'button primary', disabled: busy }, busy ? 'Đang xử lý…' : setup ? 'Tạo tài khoản' : 'Đăng nhập'))
  ));
}

function AssetForm({ asset, mutate, codeFormat, locations, catalog, initialLegacy, suppliers,role,warehouseV2 }) {
  const [type, setType] = useState(asset?.type || catalog[0]?.name || types[0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [locationId, setLocationId] = useState(String(asset?.locationId || ''));
  const locked = asset && canReturnDevice(asset);
  const device = isDevice(type);
  const specs = catalog.find(item => item.name === type)?.fields || [];
  const caption = type === 'Tên miền' ? 'Ngày hết hạn tên miền' : type === 'Phần mềm' ? 'Ngày hết hạn bản quyền' : 'Ngày hết hạn';
  const input = (name, label, props = {}) => field(name, label, { defaultValue: asset?.[name] || '', maxLength: 200, ...props });
  async function save(event) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    const payload = asset ? { ...asset, ...values } : values;
    payload.specs = Object.fromEntries(specs.map(item => [item.key, values['spec-' + item.key]]));
    for (const item of specs) delete payload['spec-' + item.key];
    payload.locationId = device && locationId ? Number(locationId) : null;
    if (payload.locationId || asset?.locationId) payload.location = '';
    if (!device) {
      payload.assignedDate = '';
      for (const name of ['brand', 'model', 'serial', 'ip', 'mac', 'location', 'owner', 'purchase', 'months', 'supplier']) payload[name] = '';
    } else {
      payload.expiry = '';
      if (asset && !isDevice(asset.type)) payload.holder = '';
    }
    if (type !== 'Tài khoản') { payload.service = ''; payload.username = ''; }
    setBusy(true); setError('');
    try {
      const result = await mutate(asset ? '/api/assets/' + asset.id : '/api/assets', asset ? 'PUT' : 'POST', payload);
      location.hash = '#tai-san/' + result.id;
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  if (asset?.archived) return h(Header, { title: 'Hồ sơ đã lưu trữ', action: h('a', { className: 'button', href: href(asset) }, 'Về hồ sơ') });
  return h(React.Fragment, null,
    h(Header, { title: asset ? 'Sửa hồ sơ' : 'Thêm tài sản', subtitle: asset ? asset.name : 'Nhập thông tin nhận diện và vòng đời.' }),
    h('form', { className: 'panel form-panel', onSubmit: save },
      h('div', { className: 'form-grid' },
        h('div', { className: 'code-preview' },
          h('span', null, 'Mã chính'), h('strong', null, asset?.id || 'Tự sinh khi lưu'),
          !asset ? h('small', null, codeFormat) : null),
        input('legacyCode', 'Mã cũ (không bắt buộc)', { maxLength: 64, defaultValue: asset?.legacyCode || initialLegacy || '', placeholder: 'Ví dụ HS-SE-000037' }),
        input('name', 'Tên tài sản', { required: true }),
        input('quantity', 'Số lượng', { type: 'number', min: 1, max: 99999, step: 1, defaultValue: asset?.quantity ?? 1, required: true }),
        h('label', { className: 'field' }, 'Loại tài sản',
          h('select', { name: 'type', value: type, disabled: locked, onChange: e => setType(e.target.value) },
            catalog.map(item => h('option', { key: item.id, value: item.name }, item.name)))),
        !locked?h(QuickType,{role,enabled:warehouseV2,mutate,onPick:setType}):null,
        h('label', { className: 'field' }, 'Tình trạng',
          h('select', { name: 'status', defaultValue: asset?.status || statuses[0], disabled: locked },
            statuses.map(item => h('option', { key: item }, item)))),
        warehouseV2?h(OptionField,{name:'statusLabel',label:'Nhãn tình trạng',category:'statusLabel',defaultValue:asset?.statusLabel,enabled:true,role,mutate}):null,
        h(OptionField,{name:'department',label:'Phòng ban',category:'department',defaultValue:asset?.department,enabled:warehouseV2,role,mutate}),
        device ? h(React.Fragment, null,
          h(OptionField,{name:'brand',label:'Nhà sản xuất',category:'brand',defaultValue:asset?.brand,enabled:warehouseV2,role,mutate,maxLength:200}),
          input('model', 'Model'), input('serial', 'Serial'),
          h('label', { className: 'field' }, 'Địa chỉ IP (mỗi dòng một địa chỉ)',
            h('textarea', { name: 'ip', rows: 2, maxLength: 200, defaultValue: asset?.ip || '' })),
          input('mac', 'MAC'),
          locations.length ? h(LocationSelect, { label: 'Vị trí', nodes: locations, value: locationId, onChange: setLocationId, empty: 'Chưa chọn vị trí' }) : null,
          !locationId && !asset?.locationId ? h(OptionField,{name:'location',label:locations.length?'Vị trí nhập tay':'Vị trí',category:'location',
            defaultValue:asset?.location,enabled:warehouseV2,role,mutate,maxLength:200}) : null,
          input('owner', 'Người sở hữu'), input('purchase', 'Ngày mua', { type: 'date' }),
          input('purchasePrice', 'Giá mua (VND)', { type: 'number', min: 0, max: 9999999999999 }),
          input('depreciationYears', 'Số năm khấu hao', { type: 'number', min: 1, max: 50 }),
          input('months', 'Số tháng bảo hành', { type: 'number', min: 1, max: 600 }),
          input('supplier', 'Nhà cung cấp', { list: 'supplier-names' }),
          h('datalist', { id: 'supplier-names' }, suppliers.map(name => h('option', { key: name, value: name })))) : h(React.Fragment, null,
          input('holder', 'Người phụ trách'), input('expiry', caption, { type: 'date' }),
          type === 'Tài khoản' ? [input('service', 'Tên dịch vụ', { required: true }), input('username', 'Tên tài khoản', { required: true })] : null)),
      specs.length ? h('div', { key: type, className: 'spec-section' }, h('h2', null, 'Thông số chuyên biệt'),
        h('div', { className: 'form-grid' }, specs.map(item => item.key==='os'&&item.kind==='text'?
          h(OptionField,{key:item.key,name:'spec-os',label:item.label,category:'os',maxLength:500,
            defaultValue:asset?.type===type?asset.specs?.os:'',enabled:warehouseV2,role,mutate}):
          h(SpecField, { key: item.key, item, value: asset?.type === type ? asset.specs?.[item.key] : '' })))) : null,
      locked ? h('p', null, 'Thiết bị đang được sử dụng bởi ' + currentHolder(asset) + '. ',
        h('a', { className: 'inline-link', href: transferHref(asset) }, 'Thu hồi thiết bị')) : null,
      h('label', { className: 'field' }, 'Ghi chú', h('textarea', { name: 'note', rows: 3, maxLength: 2000, defaultValue: asset?.note || '' })),
      h(ErrorMessage, { error }),
      h('div', { className: 'actions' }, h('a', { className: 'button', href: asset ? href(asset) : '#tai-san' }, 'Hủy'),
        h('button', { className: 'button primary', disabled: busy }, busy ? 'Đang lưu…' : 'Lưu hồ sơ'))));
}

function ImportExcel({ mutate, canUndo }) {
  const [headerRow,setHeaderRow]=useState('');
  const [table,setTable]=useState(null);
  const [tablePage,setTablePage]=useState(1);
  const [file, setFile] = useState(null);
  const [inspection, setInspection] = useState(null);
  const [mapping, setMapping] = useState([]);
  const [result, setResult] = useState(null);
  const [committed, setCommitted] = useState(false);
  const [policy, setPolicy] = useState('skip');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(mode, sheet = inspection?.sheet) {
    if (!file) return;
    const data = new FormData();
    data.append('file', file);
    data.append('mode', mode);
    if (sheet) data.append('sheet', sheet);
    if(headerRow && (!inspection || sheet===inspection.sheet)) data.append('headerRow',headerRow);
    data.append('policy', policy);
    if (mode !== 'inspect' && mode !== 'table') data.append('mapping', JSON.stringify(mapping));
    setBusy(true); setError('');
    try {
      const response = await mutate('/api/import', 'POST', data);
      if (mode === 'table') {setTable(response);setTablePage(1);}
      else if (mode === 'inspect') {
        let saved;
        try { saved = JSON.parse(localStorage.getItem('it-excel-mapping') || 'null'); } catch { saved = null; }
        setInspection(response);setHeaderRow(String(response.headerRow)); setMapping(saved?.headers?.join('\n') === response.headers.join('\n') ? saved.mapping : response.defaults);
        setResult(null); setCommitted(false);
      } else {
        setResult(response); setCommitted(mode === 'commit');
      }
    }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  return h(React.Fragment, null, h(Header, { title: 'Nhập Excel', subtitle: 'Rà soát mã trùng trước khi lưu từng dòng hợp lệ.' }),
    h('form', { className: 'panel form-panel', onSubmit: event => { event.preventDefault(); submit('inspect'); } },
      h('h2', null, '1. Chọn tệp'),
      h('p', null, 'Hỗ trợ .xlsx và CSV UTF-8, tối đa 10 MB và 10.000 dòng.'),
      field('file', 'Tệp dữ liệu', { type: 'file', accept: '.xlsx,.csv', required: true, onChange: event => {
        setFile(event.target.files[0]); setInspection(null); setResult(null); setCommitted(false);setTable(null);setHeaderRow('');
      } }),
      field('header-row','Hàng tiêu đề (trống để tự nhận diện)',{type:'number',min:1,max:100,value:headerRow,onChange:e=>{setHeaderRow(e.target.value);setInspection(null);setResult(null);}}),
      h('div', { className: 'actions' }, h('a', { className: 'button', href: '/api/excel-template', download: '' }, 'Tải mẫu Excel'),
        h('a', { className: 'button', href: '#tai-san' }, 'Về danh mục'),
        h('button', { className: 'button primary', disabled: busy }, busy ? 'Đang đọc…' : 'Đọc cột'),
        h('button',{type:'button',className:'button',disabled:busy||!file,onClick:()=>submit('table')},'Xem bảng theo tệp'))),
    table ? h('section',{className:'panel history excel-source'},h('div',{className:'panel-head'},h('h2',null,'Bảng theo định dạng nguồn'),
      h('p',null,'Hàng tiêu đề '+table.headerRow)),
      h(DataTable,{headings:table.headers.map((name,index)=> (name||'Cột')+' ('+(index+1)+')'),
        rows:table.rows.slice((tablePage-1)*50,tablePage*50).map((cells,index)=>({id:index,cells})),empty:'Tệp chưa có dữ liệu.'}),
      h('div',{className:'panel-head actions'},h('button',{className:'button',disabled:tablePage<=1,onClick:()=>setTablePage(tablePage-1)},'Trang trước'),
        h('button',{className:'button',disabled:tablePage*50>=table.rows.length,onClick:()=>setTablePage(tablePage+1)},'Trang sau'))) : null,
    h(ErrorMessage, { error }),
    inspection && !committed ? h('section', { className: 'panel form-panel history' }, h('h2', null, '2. Ghép cột'),
      h('label', { className: 'field' }, 'Trang tính', h('select', { value: inspection.sheet, disabled: busy, onChange: e => submit('inspect', e.target.value) },
        inspection.sheets.map(sheet => h('option', { key: sheet }, sheet)))),
      h('p', null, 'Ghép cột Tên tài sản. Khi thiếu mã, hệ thống dùng tên thiết bị để tạo mã nhập.'),
      inspection.groupedInventory ? h('p', null, 'Hồ sơ nghi trùng sẽ được liệt kê để đối chiếu. Chỉ các dòng mới hợp lệ được thêm.') :
      h('label', { className: 'field' }, 'Xử lý hồ sơ trùng', h('select', { value: policy, onChange: e => {
        setPolicy(e.target.value); setResult(null);
      } }, [['skip','Bỏ qua'],['update','Cập nhật thông tin hồ sơ'],['new','Tạo mã mới nếu serial không trùng']]
        .map(([key,title]) => h('option', { key, value:key }, title)))),
      h('div', { className: 'form-grid' }, inspection.headers.map((label, index) => h('label', { key: index, className: 'field' }, label || 'Cột ' + (index + 1),
        h('select', { value: mapping[index] || '', disabled: busy, onChange: event => {
          setResult(null); setMapping(previous => previous.map((key, n) => n === index ? event.target.value || null : key));
        } }, h('option', { value: '' }, 'Bỏ qua cột'), Object.entries(inspection.fields).map(([key, name]) => h('option', { key, value: key }, name)))))),
      h('div', { className: 'actions' },
        h('button', { className: 'button', disabled: busy, onClick: () => {
          try { localStorage.setItem('it-excel-mapping',JSON.stringify({ headers:inspection.headers, mapping })); setError(''); }
          catch { setError('Trình duyệt không lưu được mẫu ghép.'); }
        } }, 'Lưu mẫu ghép'),
        h('button', { className: 'button primary', disabled: busy, onClick: () => submit('preview') }, 'Xem trước và kiểm tra'))) : null,
    result ? h('section', { className: 'panel history' },
      h('div', { className: 'panel-head' }, h('div', null, h('h2', null, committed ? 'Kết quả nhập' : '3. Xem trước'),
        h('p', { role: 'status' }, (committed ? 'Đã nhập ' : 'Hợp lệ ') + result.imported + ' · Trùng ' + result.issues.filter(issue => issue.kind === 'duplicate').length +
          ' · Lỗi ' + result.issues.filter(issue => issue.kind === 'invalid').length))),
      !committed && result.examples.length ? h(DataTable, {
        headings: inspection?.groupedInventory ? ['Dòng', 'Phòng ban', 'Mã tài sản', 'Tên', 'Loại', 'Số lượng'] : ['Dòng', 'Mã tài sản', 'Tên'],
        rows: result.examples.map(item => ({
        id: item.row + ':' + item.id, cells: inspection?.groupedInventory ?
          [item.row, item.department, item.id, item.name, item.type, item.quantity] : [item.row, item.id, item.name]
      })), empty: '' }) : null,
      !committed && inspection?.groupedInventory && result.examples.length ? h(InventoryOverview, {
        assets: result.examples
      }) : null,
      result.notes?.length ? h(DataTable, { headings: ['Dòng', 'Ghi chú khi đọc Excel'],
        rows: result.notes.map((item, index) => ({ id: index, cells: [item.row, item.reason] })), empty: '' }) : null,
      result.suggestions?.length ? h(DataTable, { headings: ['Dòng', 'Người dùng trong tệp', 'Gợi ý từ danh mục nhân viên'],
        rows: result.suggestions.map(item => ({ id: item.row, cells: [item.row, item.holder, item.suggestion] })), empty: '' }) : null,
      h(DataTable, { headings: ['Dòng', 'Mã tài sản', 'Lý do'], rows: result.issues.slice(0, 100).map((issue, index) => ({
        id: index, cells: [issue.row, issue.id || '—', issue.reason]
      })), empty: 'Không có dòng bị bỏ qua.' }),
      !committed ? h('div', { className: 'panel-head' }, h('p', null, 'Dòng báo lỗi hoặc trùng chưa xử lý sẽ được bỏ qua.'),
        h('button', { className: 'button primary', disabled: busy || !result.imported, onClick: () => submit('commit') }, '4. Xác nhận nhập')) :
        result.runId && canUndo ? h('div', { className: 'panel-head' }, h('button', { className: 'button danger', disabled: busy, onClick: async () => {
          if (!window.confirm('Hoàn tác lượt nhập này?')) return;
          setBusy(true);
          try { await mutate('/api/import/' + result.runId + '/undo', 'POST'); setResult({ ...result, imported: 0, runId: null }); }
          catch (failure) { setError(failure.message); }
          finally { setBusy(false); }
        } }, 'Hoàn tác lượt nhập')) : null) : null);
}

function ModuleForm({ title, onSave, onCancel, children }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true); setError('');
    try { await onSave(form); }
    catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  return h('form', { className: 'panel form-panel module-form', onSubmit: submit },
    h('h2', null, title), children, h(ErrorMessage, { error }),
    h('div', { className: 'actions' }, h('button', { type: 'button', className: 'button', disabled: busy, onClick: onCancel }, 'Hủy'),
      h('button', { className: 'button primary', disabled: busy }, busy ? 'Đang lưu…' : 'Lưu')));
}

function AssetChoice({ assets, current, onChange }) {
  return h('label', { className: 'field' }, 'Hồ sơ tài sản',
    h('select', { name: 'asset', value: current || '', onChange: e => onChange(e.target.value), required: true },
      h('option', { value: '' }, 'Chọn tài sản'),
      assets.map(asset => h('option', { key: asset.id, value: asset.id }, asset.id + ' · ' + asset.name))));
}

function Handovers({ assets, today, mutate, people,role, warehouseV2 }) {
  const [departmentHistory,setDepartmentHistory]=useState(null);
  const [departmentError,setDepartmentError]=useState('');
  useEffect(()=>{
    if(!warehouseV2)return;
    let current=true;
    requestJson('/api/warehouse/history').then(result=>{
      if(current){setDepartmentHistory(result.items);setDepartmentError('');}
    }).catch(error=>{if(current)setDepartmentError(error.message);});
    return ()=>{current=false;};
  },[assets,warehouseV2]);
  const [mode, setMode] = useState('');
  const [selected, setSelected] = useState('');
  const [entry, setEntry] = useState(null);
  const [error, setError] = useState('');
  const [view, setView] = useState('');
  const [holderFilter, setHolderFilter] = useState('');
  const [startDate, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [page, setPage] = useState(1);
  const devices = assets.filter(asset => isDevice(asset.type));
  const current = devices.find(asset => asset.id === selected);
  const openRecord = asset => asset.events.find(event => !event[7])?.[2] === 'Đã cấp phát';
  const options = devices.filter(asset => !asset.archived && !openRecord(asset) && !canReturnDevice(asset) && !statuses.slice(2).includes(asset.status));
  function start(next, asset, record) {
    setMode(next); setSelected(asset?.id || ''); setEntry(record || null); setError('');
  }
  async function save(form) {
    const endpoint = '/api/assets/' + selected + '/handover';
    if (mode === 'edit') {
      await mutate(endpoint + '/' + entry[6], 'PUT', { ...form, stage: entry[2] === 'Đã cấp phát' ? 'outgoing' : 'incoming' });
    } else {
      await mutate(endpoint, 'POST', { ...form, operation: mode });
    }
    setMode('');
  }
  async function remove(asset, record) {
    if (!window.confirm('Hủy lượt bàn giao của ' + asset.name + '? Lượt này sẽ được đánh dấu Đã hủy trong lịch sử.')) return;
    setError('');
    try { await mutate('/api/assets/' + asset.id + '/handover/' + record[6], 'DELETE'); setMode(''); }
    catch (failure) { setError(failure.message); }
  }
  const records = devices.flatMap(asset => asset.events.map(record => ({ asset, record })))
    .filter(({ asset, record }) => (!holderFilter || fold(record[1]).includes(fold(holderFilter))) &&
      (!startDate || record[0] >= startDate) && (!end || record[0] <= end) &&
      (!view || (!record[7] && (view === 'returned' ? record[2] === 'Đã thu hồi' :
        record[2] === 'Đã cấp phát' && openRecord(asset) && record[6] === asset.events.find(event => !event[7])?.[6]))))
    .sort((a, b) => b.record[0].localeCompare(a.record[0]) || b.record[6] - a.record[6]);
  const actual = Math.min(page, Math.max(1, Math.ceil(records.length / 50)));
  return h(React.Fragment, null,
    h(Header, { title: 'Cấp phát / Thu hồi', subtitle: 'Theo dõi người nhận, tình trạng và biên bản giao nhận.',
      action: h('div',{className:'actions'},h('a',{className:'button',href:'#kho-it'},'Mở Kho IT'),
        role!=='viewer'?h('button', { className: 'button primary', onClick: () => start('assign') }, 'Thêm cấp phát'):null) }),
    warehouseV2?h(DepartmentIssueSummary,{items:departmentHistory,error:departmentError}):null,
    h(SummaryStrip,{entries:[['Đang cấp',devices.filter(openRecord).length,()=>{setView('active');setPage(1);}],
      ['Thu hồi trong tháng',devices.flatMap(asset=>asset.events).filter(event=>!event[7]&&event[2]==='Đã thu hồi'&&event[0].slice(0,7)===today.slice(0,7)).length,
        ()=>{setView('returned');setStart(today.slice(0,7)+'-01');setEnd(today);setPage(1);}]]}),
    mode ? h(ModuleForm, { key: mode + (entry?.[6] || ''), title: mode === 'assign' ? 'Thêm cấp phát' : mode === 'return' ? 'Thu hồi thiết bị' : 'Sửa lượt giao nhận',
      onSave: save, onCancel: () => setMode('') },
      mode === 'assign' ? h(AssetChoice, { assets: options, current: selected, onChange: setSelected }) : h('p', null, current?.name),
      mode !== 'return' ? h(React.Fragment, null,
        field('holder', 'Người nhận', { required: true, maxLength: 200, defaultValue: entry?.[1] || '', list: 'handover-people' }),
        h('datalist', { id: 'handover-people' }, people.map(name => h('option', { key: name, value: name })))) : null,
      mode !== 'edit' ? field('date', mode === 'assign' ? 'Ngày giao' : 'Ngày trả', { type: 'date', defaultValue: today, required: true, max: today }) : null,
      mode !== 'edit' ? h('label', { className: 'field' }, 'Tình trạng',
        h('select', { name: 'condition' }, (mode === 'return' ? ['Sẵn sàng cấp lại', 'Đang sửa', 'Hỏng'] : ['Hoạt động tốt', 'Đã qua sử dụng'])
          .map(item => h('option', { key: item }, item)))) : null,
      field('accessories', 'Phụ kiện', { maxLength: 500, defaultValue: entry?.[3] || '' }),
      h('label', { className: 'field' }, 'Ghi chú', h('textarea', { name: 'note', rows: 2, maxLength: 2000, defaultValue: entry?.[4] || '' }))) : null,
    h('section', { className: 'panel' },
      h('div', { className: 'panel-head' }, h('h2', null, 'Lịch sử giao nhận'),
        h('div', { className: 'segments' }, [['', 'Tất cả'], ['active', 'Đang cấp'], ['returned', 'Đã thu hồi']].map(([key, label]) =>
          h('button', { key, 'aria-pressed': view === key, onClick: () => { setView(key); setPage(1); } }, label)))),
      h('div', { className: 'panel-head' },
        h(Filter,{label:'Nhân viên',value:holderFilter,options:[...new Set([...people,...records.map(({record})=>record[1])])],
          onChange:value=>{setHolderFilter(value);setPage(1);}}),
        field('start-filter', 'Từ ngày', { type: 'date', value: startDate, onChange: e => { setStart(e.target.value); setPage(1); } }),
        field('end-filter', 'Đến ngày', { type: 'date', value: end, onChange: e => { setEnd(e.target.value); setPage(1); } })),
      h(ErrorMessage, { error }),
      h(DataTable, { headings: ['Tài sản', 'Ngày', 'Người nhận', 'Trạng thái', 'Thao tác'], rows: records.slice((actual-1)*50, actual*50).map(({ asset, record }) => ({
        id: record[6] + record[2],
        cells: [h(AssetLink, { asset }), date(record[0]), record[1], record[7] ? 'Đã hủy' : record[2],
          h('div', { className: 'row-actions' },
            role!=='viewer' && !asset.archived && !record[7] ? [
              record[2] === 'Đã cấp phát' && openRecord(asset) && record[6] === asset.events.find(event => !event[7])?.[6] ?
                h('button', { key: 'return', className: 'text-button', onClick: () => start('return', asset) }, 'Thu hồi') : null,
              h('button', { key: 'edit', className: 'text-button', onClick: () => start('edit', asset, record) }, 'Sửa'),
              role==='admin'?h('button', { key: 'delete', className: 'text-button danger', onClick: () => remove(asset, record) }, 'Xóa'):null
            ] : null,
            h('a', { className: 'text-button', href: '/api/assets/' + asset.id + '/handover/' + record[6] + '/pdf', download: '' }, 'PDF'))]
      })), empty: 'Chưa có lượt bàn giao phù hợp.' }),
      h('div', { className: 'panel-head actions' },
        h('button', { className: 'button', disabled: actual <= 1, onClick: () => setPage(actual-1) }, 'Trang trước'),
        h('button', { className: 'button', disabled: actual*50 >= records.length, onClick: () => setPage(actual+1) }, 'Trang sau'))));
}

function Lifecycle({ assets, today, mutate,role }) {
  const [mode, setMode] = useState('');
  const [selected, setSelected] = useState('');
  const [limit, setLimit] = useState('all');
  const [error, setError] = useState('');
  const active = assets.filter(asset => !asset.archived);
  const current = active.find(asset => asset.id === selected);
  const shown = active.filter(asset => asset.expiry && (limit === 'all' ||
    (limit === 'overdue' ? remaining(asset, today) < 0 : remaining(asset, today) >= 0 && remaining(asset, today) <= Number(limit))))
    .sort((a, b) => a.expiry.localeCompare(b.expiry));
  async function save(form) {
    await mutate('/api/assets/' + selected + '/deadline', 'PUT', form);
    setMode('');
  }
  async function remove(asset) {
    if (!window.confirm('Xóa mốc hạn của ' + asset.name + '? Hồ sơ tài sản vẫn được giữ.')) return;
    setError('');
    try { await mutate('/api/assets/' + asset.id + '/deadline', 'DELETE'); setMode(''); }
    catch (failure) { setError(failure.message); }
  }
  return h(React.Fragment, null,
    h(Header, { title: 'Bảo hành / Vòng đời', subtitle: 'Quản lý thời hạn bảo hành, bản quyền, tài khoản và tên miền.',
      action:role!=='viewer'?h('button', { className: 'button primary', onClick: () => { setSelected(''); setMode('add'); setError(''); } }, 'Thêm mốc hạn'):null }),
    h(SummaryStrip,{entries:[[30,60].map(days=>['Trong '+days+' ngày',active.filter(asset=>asset.expiry&&remaining(asset,today)>=0&&remaining(asset,today)<=days).length,
      ()=>setLimit(String(days))]),[['Đã hết hạn',active.filter(asset=>asset.expiry&&remaining(asset,today)<0).length,()=>setLimit('overdue')]]].flat()}),
    mode ? h(ModuleForm, { key: mode + selected, title: mode === 'add' ? 'Thêm mốc hạn' : 'Sửa mốc hạn', onSave: save, onCancel: () => setMode('') },
      mode === 'add' ? h(AssetChoice, { assets: active.filter(asset => !asset.expiry), current: selected, onChange: setSelected }) : h('p', null, current?.name),
      current ? current.deadline ? field('expiry', 'Ngày hết hạn', { type: 'date', defaultValue: current.expiry, required: true }) : [
        field('purchase', 'Ngày mua', { type: 'date', defaultValue: current.purchase, required: true }),
        field('months', 'Số tháng bảo hành', { type: 'number', min: 1, max: 600, defaultValue: current.months, required: true })
      ] : null) : null,
    h('section', { className: 'panel' }, h('div', { className: 'panel-head' }, h('h2', null, 'Danh sách mốc hạn'),
      h('div', { className: 'segments', 'aria-label': 'Lọc mốc hạn' }, [['all', 'Tất cả'], ['60','60 ngày'],['30', '30 ngày'], ['15', '15 ngày'], ['7', '7 ngày'], ['overdue', 'Quá hạn']]
        .map(([key, label]) => h('button', { key, 'aria-pressed': limit === key, onClick: () => setLimit(key) }, label)))),
      h(ErrorMessage, { error }),
      h(DataTable, { headings: ['Tài sản', 'Loại hạn', 'Ngày hết hạn', 'Tình trạng', 'Thao tác'], rows: shown.map(asset => ({
        id: asset.id, cells: [h(AssetLink, { asset }), asset.deadline || 'Bảo hành', date(asset.expiry),
          h(Badge, { tone: deadlineClass(remaining(asset, today)) }, formatDeadline(remaining(asset, today))),
          role!=='viewer'?h('div', { className: 'row-actions' },
            h('button', { className: 'text-button', onClick: () => { setSelected(asset.id); setMode('edit'); setError(''); } }, 'Sửa'),
            role==='admin'?h('button', { className: 'text-button danger', onClick: () => remove(asset) }, 'Xóa'):null):'—']
      })), empty: 'Không có mốc hạn phù hợp.' })),
    h(ManagedDeadlines, { assets, mutate,role }),
    h(ReplacementReview, { assets: active, today }));
}

function ReplacementReview({ assets, today }) {
  const [page, setPage] = useState(1);
  const findings = assets.filter(asset => isDevice(asset.type)).flatMap(asset => {
    const reasons = [];
    if (fold(asset.note || '').includes('can nang cap')) reasons.push('Ghi chú cần nâng cấp');
    if (asset.purchase && asset.depreciationYears) {
      const end = new Date(asset.purchase);
      end.setUTCFullYear(end.getUTCFullYear() + Number(asset.depreciationYears));
      if (end.getTime() <= Date.parse(today)) reasons.push('Đã hết số năm khấu hao');
    }
    return reasons.length ? [{ asset, reasons }] : [];
  });
  return h('section', { className: 'panel history' }, h('div', { className: 'panel-head' },
    h('div', null, h('h2', null, 'Thiết bị cần rà soát'), h('p', null, 'Dựa trên ghi chú nâng cấp và số năm khấu hao.'))),
    h(DataTable, { headings: ['Thiết bị', 'Lý do'], rows: findings.slice((page-1)*50,page*50).map(({ asset, reasons }) => ({
      id: asset.id, cells: [h(AssetLink, { asset }), reasons.join(', ')] })), empty: 'Chưa có thiết bị cần rà soát.' }),
    findings.length > 50 ? h('div', { className: 'panel-head actions' },
      h('button', { className: 'button', disabled: page <= 1, onClick: () => setPage(page-1) }, 'Trang trước'),
      h('button', { className: 'button', disabled: page*50 >= findings.length, onClick: () => setPage(page+1) }, 'Trang sau')) : null);
}

function ManagedDeadlines({ assets, mutate,role }) {
  const labels = ['Bảo hành', 'Bản quyền phần mềm', 'Tài khoản', 'Tên miền', 'Chứng chỉ SSL', 'Hợp đồng bảo trì'];
  const [kind, setKind] = useState('');
  const [windowSize, setWindow] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState({ items: [], total: 0 });
  const [selected, setSelected] = useState(null);
  const [attachment, setAttachment] = useState(null);
  const [error, setError] = useState('');
  async function load() {
    try { setData(await requestJson('/api/deadlines?' + new URLSearchParams({ kind, window: windowSize, page, query }))); setError(''); }
    catch (failure) { setError(failure.message); }
  }
  useEffect(() => { const timer = setTimeout(load, 150); return () => clearTimeout(timer); }, [kind, windowSize, page, query]);
  return h('section', { className: 'panel history' },
    h('div', { className: 'panel-head' }, h('div', null, h('h2', null, 'Hạn bổ sung và hợp đồng'),
      h('p', null, 'Quản lý nhiều mốc trên một thiết bị hoặc mốc độc lập như tên miền và SSL.')),
      role!=='viewer'?h('button', { className: 'button primary', onClick: () => setSelected({}) }, 'Thêm hạn bổ sung'):null),
    h('div', { className: 'panel-head' },
      field('deadline-query', 'Tìm theo tài sản hoặc tên hạn', { type: 'search', value: query, onChange: e => { setQuery(e.target.value); setPage(1); } }),
      h(Filter, { label: 'Loại hạn', value: kind, options: labels, onChange: value => { setKind(value); setPage(1); } }),
      h('label', { className: 'field' }, 'Khoảng thời gian', h('select', { value: windowSize, onChange: e => { setWindow(e.target.value); setPage(1); } },
        [['', 'Tất cả'], ['overdue', 'Quá hạn'], ...[7,15,30,60,90].map(day => [String(day), day + ' ngày'])]
          .map(([key,label]) => h('option', { key, value: key }, label))))),
    h(ErrorMessage, { error }),
    attachment ? h('form', { className: 'form-panel', onSubmit: async event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      try { await mutate('/api/deadlines/' + attachment.id + '/documents', 'POST', form); setAttachment(null); await load(); }
      catch (failure) { setError(failure.message); }
    } }, h('h2', null, 'Đính kèm hợp đồng · ' + attachment.title),
    field('file', 'Hợp đồng PDF', { type: 'file', accept: '.pdf', required: true }),
    h('div', { className: 'actions' }, h('button', { type: 'button', className: 'button', onClick: () => setAttachment(null) }, 'Hủy'),
      h('button', { className: 'button primary' }, 'Tải lên'))) : null,
    selected ? h(ModuleForm, { key: String(selected.id) + ':' + !!selected.renew, title: selected.renew ? 'Gia hạn' : selected.id ? 'Sửa mốc' : 'Tạo mốc hạn',
      onCancel: () => setSelected(null), onSave: async values => {
        await mutate('/api/deadlines' + (selected.id ? '/' + selected.id : ''), selected.id ? 'PUT' : 'POST',
          selected.renew ? { expires: values.expires, operation: 'renew' } : values);
        setSelected(null); await load();
      } },
      selected.renew ? field('expires', 'Ngày hết hạn mới', { type: 'date', required: true }) : h('div', { className: 'form-grid' },
        field('title', 'Tên mốc', { required: true, defaultValue: selected.title }),
        h('label', { className: 'field' }, 'Loại hạn', h('select', { name: 'kind', defaultValue: selected.kind },
          labels.map(item => h('option', { key: item }, item)))),
        h('label', { className: 'field' }, 'Tài sản liên quan', h('select', { name: 'assetId', defaultValue: selected.asset_id || '' },
          h('option', { value: '' }, 'Không gắn tài sản'), assets.filter(asset => !asset.archived || asset.id === selected.asset_id).map(asset =>
            h('option', { key: asset.id, value: asset.id }, asset.id + ' · ' + asset.name)))),
        field('started', 'Ngày bắt đầu', { type: 'date', defaultValue: selected.started }),
        field('expires', 'Ngày hết hạn', { type: 'date', required: true, defaultValue: selected.expires }),
        field('supplier', 'Nhà cung cấp', { defaultValue: selected.supplier }),
        field('cost', 'Chi phí (VND)', { type: 'number', min: 0, defaultValue: selected.cost ?? '' }),
        field('note', 'Ghi chú', { defaultValue: selected.note }),
        h('label', { className: 'check' }, h('input', { name: 'handled', type: 'checkbox', value: 'yes', defaultChecked: !!selected.handled }), 'Đã xử lý'))) : null,
    h(DataTable, { headings: ['Mốc hạn', 'Loại', 'Hết hạn', 'Tình trạng', 'Thao tác'],
      rows: data.items.map(item => ({ id: item.id, cells: [h('div', null, h('strong', null, item.title),
        item.asset_id ? h('p', null, h('a', { href: '#tai-san/' + item.asset_id }, item.asset_name || item.asset_id)) : null,
        item.documents?.map(doc => h('p', { key: doc.id }, h('a', { href: '/api/deadlines/' + item.id + '/documents/' + doc.id, download: '' }, doc.name))),
        item.renewals.length ? h('details', null, h('summary', null, 'Lịch sử gia hạn'), h('ul', null, item.renewals.map(period =>
          h('li', { key: period.id }, date(period.previous) + ' → ' + date(period.expires))))) : null),
        item.kind, date(item.expires), h(Badge, { tone: item.handled ? 'green' : deadlineClass(item.remaining) }, item.handled ? 'Đã xử lý' : formatDeadline(item.remaining)),
        role!=='viewer'?h('div', { className: 'row-actions' },
          h('button', { className: 'text-button', onClick: () => setSelected({ ...item, renew: true }) }, 'Gia hạn'),
          h('button', { className: 'text-button', onClick: () => setSelected(item) }, 'Sửa'),
          h('button', { className: 'text-button', onClick: () => setAttachment(item) }, 'Đính kèm PDF'),
          role==='admin'?h('button', { className: 'text-button danger', onClick: async () => {
            if (!window.confirm('Xóa mốc hạn ' + item.title + '?')) return;
            try { await mutate('/api/deadlines/' + item.id, 'DELETE'); await load(); }
            catch (failure) { setError(failure.message); }
          } }, 'Xóa'):null):'—'] })), empty: 'Chưa có mốc hạn bổ sung phù hợp.' }),
    h('div', { className: 'panel-head actions' },
      h('button', { className: 'button', disabled: page <= 1, onClick: () => setPage(page-1) }, 'Trang trước'),
      h('button', { className: 'button', disabled: page*50 >= data.total, onClick: () => setPage(page+1) }, 'Trang sau')));
}

function LocationSelect({ label, nodes, value, onChange, empty }) {
  return h('label', { className: 'field' }, label,
    h('select', { value, onChange: event => onChange(event.target.value) },
      h('option', { value: '' }, empty),
      [...nodes].sort((a, b) => a.path.localeCompare(b.path, 'vi')).map(node =>
        h('option', { key: node.id, value: String(node.id) }, node.path))));
}

function Locations({ nodes, mutate }) {
  const [edit, setEdit] = useState(null);
  const [parent, setParent] = useState('');
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(null);
  const grouped = new Map();
  for (const node of nodes) {
    const siblings = grouped.get(node.parent_id) || [];
    siblings.push(node);
    grouped.set(node.parent_id, siblings);
  }
  function start(node, parentId) {
    setEdit(node || {}); setParent(String(parentId || '')); setError('');
  }
  async function save(values) {
    await mutate('/api/locations' + (edit.id ? '/' + edit.id : ''), edit.id ? 'PUT' : 'POST',
      { name: values.name, parentId: parent ? Number(parent) : null });
    setEdit(null);
  }
  async function remove(node) {
    if (!window.confirm('Xóa vị trí ' + node.path + '?')) return;
    setError('');
    try { await mutate('/api/locations/' + node.id, 'DELETE'); }
    catch (failure) { setError(failure.message); }
  }
  async function move(event, target) {
    event.preventDefault(); event.stopPropagation();
    const source = nodes.find(node => node.id === dragging);
    setDragging(null); setError('');
    if (!source || source.id === target?.id || source.parent_id === (target?.id ?? null)) return;
    try { await mutate('/api/locations/' + source.id, 'PUT', { name: source.name, parentId: target?.id ?? null }); }
    catch (failure) { setError(failure.message); }
  }
  function renderTree(parentId) {
    const children = grouped.get(parentId);
    if (!children?.length) return null;
    return h('ul', { className: 'location-tree' }, children.map(node => h('li', { key: node.id },
      h('div', { className: 'location-row',
        onDragOver: event => { if (dragging && dragging !== node.id) event.preventDefault(); },
        onDrop: event => move(event, node) },
      h('div', { className: 'location-name', draggable: true,
        onDragStart: event => { event.dataTransfer.setData('text/plain', String(node.id)); setDragging(node.id); },
        onDragEnd: () => setDragging(null) },
      h(Icon, { name: 'asset' }), h('strong', null, node.name),
      h(Badge, { tone: 'green' }, node.totalCount + ' tài sản')),
      h('div', { className: 'row-actions' },
        h('button', { className: 'text-button', onClick: () => start(null, node.id) }, 'Thêm cấp con'),
        h('button', { className: 'text-button', onClick: () => start(node, node.parent_id) }, 'Sửa / Di chuyển'),
        h('button', { className: 'text-button danger', onClick: () => remove(node) }, 'Xóa'))),
      renderTree(node.id))));
  }
  return h(React.Fragment, null,
    h(Header, { title: 'Vị trí nhà máy', subtitle: 'Quản lý vị trí và xem số tài sản trong từng nhánh.',
      action: h('button', { className: 'button primary', onClick: () => start(null, null) }, 'Thêm vị trí') }),
    edit ? h(ModuleForm, { key: edit.id || 'new', title: edit.id ? 'Sửa hoặc di chuyển vị trí' : 'Thêm vị trí',
      onSave: save, onCancel: () => setEdit(null) },
    field('name', 'Tên vị trí', { defaultValue: edit.name || '', maxLength: 120, required: true }),
    h(LocationSelect, { label: 'Vị trí cha', nodes: nodes.filter(node => node.id !== edit.id && !node.ancestors.includes(edit.id)),
      value: parent, onChange: setParent, empty: 'Cấp gốc' })) : null,
    h('section', { className: 'panel location-panel',
      onDragOver: event => { if (dragging) event.preventDefault(); }, onDrop: event => move(event, null) },
    h('div', { className: 'panel-head' }, h('h2', null, 'Cây vị trí'),
      dragging ? h('p', null, 'Thả vào khoảng trống để chuyển về cấp gốc.') : null),
    h(ErrorMessage, { error }),
    nodes.length ? renderTree(null) : h('p', { className: 'empty' }, 'Chưa có vị trí. Thêm nhà máy hoặc khu vực để bắt đầu.')));
}

function specDisplay(value) {
  if (value === 'true') return 'Có';
  if (value === 'false') return 'Không';
  return value == null || value === '' ? '—' : String(value);
}

function SpecField({ item, value }) {
  const name = 'spec-' + item.key;
  if (item.kind === 'select' || item.kind === 'bool') {
    const options = item.kind === 'bool' ? [['true', 'Có'], ['false', 'Không']] : item.choices.map(choice => [choice, choice]);
    return h('label', { className: 'field' }, item.label,
      h('select', { name, required: item.required, defaultValue: value ?? '' },
        h('option', { value: '' }, 'Chọn giá trị'), options.map(([key, label]) => h('option', { key, value: key }, label))));
  }
  return field(name, item.label, { type: item.kind, step: item.kind === 'number' ? 'any' : undefined,
    required: item.required, defaultValue: value ?? '', maxLength: 500 });
}

function TypeCatalog({ catalog, mutate, assets, role, warehouseV2 }) {
  const [editing, setEditing] = useState(null);
  const [fields, setFields] = useState([]);
  const [error, setError] = useState('');
  const [merging,setMerging]=useState(null);
  const usage=name=>assets.filter(asset=>asset.type===name).length;
  function open(item) {
    setEditing(item || {}); setFields((item?.fields || []).map(field => ({ ...field, choices: field.choices.join(', ') }))); setError('');
  }
  function edit(index, key, value) {
    setFields(current => current.map((field, n) => n === index ? { ...field, [key]: value } : field));
  }
  async function save(values) {
    await mutate('/api/types' + (editing.id ? '/' + editing.id : ''), editing.id ? 'PUT' : 'POST',
      { ...values, fields: fields.map(field => ({ ...field, choices: field.choices.split(',').map(value => value.trim()).filter(Boolean) })) });
    setEditing(null);
  }
  async function remove(item) {
    if(warehouseV2&&usage(item.name)){setMerging(item);return;}
    if (!window.confirm('Xóa loại ' + item.name + '?')) return;
    setError('');
    try { await mutate('/api/types/' + item.id, 'DELETE'); }
    catch (failure) { setError(failure.message); }
  }
  return h(React.Fragment, null,
    h(Header, { title: 'Danh mục loại', subtitle: 'Quản lý ký hiệu tạo mã và thông số riêng của thiết bị.',
      action:role==='admin'?h('button', { className: 'button primary', onClick: () => open() }, 'Thêm loại'):null }),
    h(SummaryStrip,{entries:[['Loại tài sản',catalog.length],['Hồ sơ đang theo dõi',assets.filter(item=>!item.archived).length]]}),
    merging?h(DialogForm,{title:'Gộp và xóa '+merging.name,onCancel:()=>setMerging(null),onSave:async values=>{
      await mutate('/api/types/'+merging.id+'?replacement='+encodeURIComponent(values.replacement),'DELETE');setMerging(null);
    }},h('p',null,'Có '+usage(merging.name)+' hồ sơ đang dùng loại này.'),
      h('label',{className:'field'},'Gộp sang',h('select',{name:'replacement',required:true},
        h('option',{value:''},'Chọn loại'),catalog.filter(item=>item.id!==merging.id&&isDevice(item.name)).map(item=>h('option',{key:item.id},item.name))))):null,
    editing ? h(ModuleForm, { key: editing.id || 'new', title: editing.id ? 'Sửa loại tài sản' : 'Thêm loại tài sản', onSave: save, onCancel: () => setEditing(null) },
      h('div', { className: 'form-grid' },
        field('name', 'Tên loại', { required: true, defaultValue: editing.name, maxLength: 100 }),
        field('code', 'Ký hiệu mã', { required: true, defaultValue: editing.code, minLength: 2, maxLength: 6 }),
        field('icon', 'Biểu tượng (tùy chọn)', { defaultValue: editing.icon, maxLength: 12 })),
      fields.map((item, index) => h('fieldset', { className: 'type-field', key: index },
        h('div', { className: 'form-grid' },
          field('key-' + index, 'Khóa trường', { required: true, value: item.key, pattern: '[a-z][a-zA-Z0-9_]{0,29}', onChange: e => edit(index, 'key', e.target.value) }),
          field('label-' + index, 'Tên hiển thị', { required: true, value: item.label, onChange: e => edit(index, 'label', e.target.value) }),
          h('label', { className: 'field' }, 'Kiểu dữ liệu', h('select', { value: item.kind, onChange: e => edit(index, 'kind', e.target.value) },
            [['text', 'Chữ'], ['number', 'Số'], ['date', 'Ngày'], ['select', 'Danh sách'], ['bool', 'Có / Không']].map(([key, title]) => h('option', { key, value: key }, title)))),
          item.kind === 'select' ? field('choices-' + index, 'Lựa chọn, cách nhau bằng dấu phẩy', { required: true, value: item.choices, onChange: e => edit(index, 'choices', e.target.value) }) : null),
        h('div', { className: 'row-actions' },
          h('label', { className: 'check' }, h('input', { type: 'checkbox', checked: item.required, onChange: e => edit(index, 'required', e.target.checked) }), 'Bắt buộc'),
          h('button', { type: 'button', className: 'text-button', disabled: index === 0, onClick: () => setFields(current => {
            const reordered = [...current]; [reordered[index - 1], reordered[index]] = [reordered[index], reordered[index - 1]]; return reordered;
          }) }, 'Đưa lên'),
          h('button', { type: 'button', className: 'text-button danger', onClick: () => setFields(current => current.filter((_, n) => n !== index)) }, 'Xóa trường')))),
      h('div', null, h('button', { type: 'button', className: 'button', onClick: () =>
        setFields(current => [...current, { key: '', label: '', kind: 'text', choices: '', required: false }]) }, 'Thêm trường'))) : null,
    h('section', { className: 'panel' }, h(ErrorMessage, { error }),
      h(DataTable, { headings: ['Loại', 'Ký hiệu mã', 'Trường riêng', 'Thao tác'],
        rows: catalog.map(item => ({ id: item.id, cells: [h('strong', null, item.icon ? item.icon + ' ' + item.name : item.name),
          item.code, item.fields.map(field => field.label).join(', ') || '—', role==='admin'?h('div', { className: 'row-actions' },
            h('button', { className: 'text-button', onClick: () => open(item) }, 'Sửa'),
            h('button', { className: 'text-button danger', onClick: () => remove(item) }, 'Xóa')):'—'] })), empty: 'Chưa có loại tài sản.' })));
}

function Audit({ route }) {
  const [code, setCode] = useState(new URLSearchParams(route.split('?')[1]).get('ma') || '');
  const [action, setAction] = useState('');
  const [actor, setActor] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState({ items: [], more: false });
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState(null);
  useEffect(() => {
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const result = await requestJson('/api/audit?' + new URLSearchParams({ code, action, actor, from: start, to: end, page }));
        if (active) { setData(result); setError(''); }
      } catch (failure) { if (active) setError(failure.message); }
    }, 180);
    return () => { clearTimeout(timer); active = false; };
  }, [code, action, actor, start, end, page]);
  const labels = { insert: 'Thêm', update: 'Cập nhật', delete: 'Xóa', login: 'Đăng nhập', send: 'Gửi nhắc' };
  const objects = { assets: 'Tài sản', locations: 'Vị trí', handovers: 'Bàn giao', asset_types: 'Danh mục loại' };
  const pretty = value => value ? JSON.stringify(JSON.parse(value), null, 2) : '—';
  return h(React.Fragment, null, h(Header, { title: 'Nhật ký hệ thống', subtitle: 'Xem thay đổi đã lưu theo tài sản và thao tác.',
    action: h('a', { className: 'button', download: '', href: '/api/audit?' + new URLSearchParams({ code, action, actor, from: start, to: end, format: 'xlsx' }) }, 'Xuất Excel') }),
    h(SummaryStrip,{entries:[['Sự kiện trên trang',data.items.length],...Object.entries(labels).filter(([key])=>data.items.some(item=>item.action===key))
      .map(([key,label])=>[label,data.items.filter(item=>item.action===key).length,()=>{setAction(key);setPage(1);}] )]}),
    h('section', { className: 'panel' }, h('div', { className: 'panel-head' },
      field('audit-code', 'Mã đối tượng', { type: 'search', value: code, onChange: e => { setCode(e.target.value); setPage(1); } }),
      field('audit-actor', 'Người thao tác', { value: actor, onChange: e => { setActor(e.target.value); setPage(1); } }),
      field('audit-from', 'Từ ngày', { type: 'date', value: start, onChange: e => { setStart(e.target.value); setPage(1); } }),
      field('audit-to', 'Đến ngày', { type: 'date', value: end, onChange: e => { setEnd(e.target.value); setPage(1); } }),
      h('label', { className: 'field' }, 'Thao tác', h('select', { value: action, onChange: e => { setAction(e.target.value); setPage(1); } },
        h('option', { value: '' }, 'Tất cả'), Object.entries(labels).map(([key, title]) => h('option', { key, value: key }, title))))),
    h(ErrorMessage, { error }),
    h(DataTable, { headings: ['Thời gian', 'Người thao tác', 'Đối tượng', 'Thao tác', 'Chi tiết'],
      rows: data.items.map(item => ({ id: item.id, cells: [
        new Date(item.created_at.replace(' ', 'T') + 'Z').toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }),
        item.actor, (objects[item.object_type] || item.object_type) + ' ' + item.object_id, labels[item.action] || item.action,
        h('button', { className: 'text-button', onClick: () => setExpanded(item) }, 'Xem thay đổi')] })), empty: 'Chưa có thao tác phù hợp.' }),
    h('div', { className: 'panel-head actions' },
      h('button', { className: 'button', disabled: page <= 1, onClick: () => setPage(page - 1) }, 'Trang trước'),
      h('button', { className: 'button', disabled: !data.more, onClick: () => setPage(page + 1) }, 'Trang sau'))),
    expanded ? h('section', { className: 'panel form-panel history' }, h('h2', null, 'Thay đổi của ' + expanded.object_id),
      h('div', { className: 'detail-grid' }, h('div', null, h('h3', null, 'Trước'), h('pre', null, pretty(expanded.old_data))),
        h('div', null, h('h3', null, 'Sau'), h('pre', null, pretty(expanded.new_data)))),
      h('div', null, h('button', { className: 'button', onClick: () => setExpanded(null) }, 'Đóng'))) : null);
}

const roleLabels = { admin: 'ADMIN', tech: 'KỸ THUẬT', viewer: 'CHỈ XEM' };

function Topbar({ assets, auth, products, inStock, onToggle, expandedNav, today, people = [] }) {
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [mobile, setMobile] = useState(false);
  const input = React.useRef(null);
  const mobileDialog = React.useRef(null);
  const needle = fold(query.trim());
  const results = needle ? assets.filter(asset => !asset.archived && fold(assetSearch(asset)).includes(needle)).slice(0, 8) : [];
  const groups = [...new Set(results.map(asset => asset.type))];
  const matches=needle?products.filter(item=>fold(item.name+' '+item.department+' '+item.note).includes(needle)).slice(0,8):[];
  const names=needle?[...new Set([...people,...assets.filter(asset=>!asset.archived).map(currentHolder)].filter(Boolean))]
    .filter(name=>fold(name).includes(needle)).slice(0,5):[];
  const departments=needle?[...new Set(assets.filter(asset=>!asset.archived).map(asset=>asset.department).filter(Boolean))]
    .filter(name=>fold(name).includes(needle)).slice(0,5):[];
  useEffect(() => {
    function shortcut(event) {
      if (((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') ||
        (event.key === '/' && !event.altKey && !event.ctrlKey && !event.metaKey && !event.target.closest('input,textarea,select,[contenteditable]'))) {
        event.preventDefault(); input.current?.focus();
      }
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);
  useEffect(() => { if (mobile) mobileDialog.current.showModal(); }, [mobile]);
  function highlight(value) {
    const from = fold(value).indexOf(needle);
    if (from < 0) return value;
    return [value.slice(0, from), h('mark', { key: 'match' }, value.slice(from, from + needle.length)), value.slice(from + needle.length)];
  }
  const due = assets.filter(asset => !asset.archived && remaining(asset, today) >= 0 && remaining(asset, today) <= 30).length;
  return h('header', { className: 'topbar' },
    h('button', { className: 'chrome-icon nav-toggle', type: 'button', 'aria-label': 'Bật hoặc tắt menu',
      'aria-expanded': expandedNav, 'aria-controls': 'primary-navigation', onClick: onToggle }, h(Icon, { name: 'menu' })),
    h('a', { href: '#tong-quan', className: 'brand' },
      h('span', { className: 'brand-mark' }, h('img', { src: './icon-192.png', alt: 'IT Support Demo' })),
      h('span', { className: 'brand-word' }, 'IT Support Demo')),
    h('form', { className: 'global-search', onSubmit: event => {
      event.preventDefault();
      if (needle) { setExpanded(false); location.hash = (inStock||matches.length&&!results.length?'#kho-it':'#tim-kiem')+'?q='+encodeURIComponent(query.trim()); }
    }, onBlur: event => { if (!event.currentTarget.contains(event.relatedTarget)) setExpanded(false); } },
    h(Icon, { name: 'search' }),
    h('input', { ref: input, type: 'search', value: query, 'aria-label': 'Tìm tài sản toàn trang', placeholder: 'Tìm mã, tên, serial, IP, người dùng…',
      onChange: event => { setQuery(event.target.value); setExpanded(true); }, onFocus: () => setExpanded(true),
      onKeyDown: event => { if (event.key === 'Escape') setExpanded(false); } }),
    expanded && needle ? h('div', { className: 'search-results' },
      names.length?h('section',null,h('strong',null,'Nhân viên'),names.map(name=>h('a',{key:name,
        href:'#tai-san?nguoi='+encodeURIComponent(name),onClick:()=>setExpanded(false)},highlight(name)))):null,
      departments.length?h('section',null,h('strong',null,'Phòng ban'),departments.map(name=>h('a',{key:name,
        href:'#tai-san?phong-ban='+encodeURIComponent(name),onClick:()=>setExpanded(false)},highlight(name)))):null,
      matches.length?h('section',null,h('strong',null,'Kho IT'),matches.map(item=>h('a',{key:item.id,href:'#kho-it?q='+encodeURIComponent(item.name),onClick:()=>setExpanded(false)},
        highlight(item.name),h('small',null,'Tồn '+item.quantity)))):null,
      groups.length ? groups.map(group =>
      h('section', { key: group }, h('strong', null, group), results.filter(asset => asset.type === group).map(asset =>
        h('a', { key: asset.id, href: href(asset), onClick: () => setExpanded(false) }, highlight(asset.name),
          h('small', null, highlight([asset.id, asset.legacyCode, asset.ip, asset.specs?.hostname, asset.serial, asset.holder].filter(Boolean).join(' · ')))))))
      : !matches.length&&!names.length&&!departments.length?h('p', null, 'Không tìm thấy kết quả.'):null) : null),
    h('a', { className: 'button chrome-qr', href: '#quet-qr' }, 'Quét QR'),
    h('button', { className: 'button mobile-button', onClick: () => setMobile(true) }, 'Ứng dụng di động'),
    h('a', { className: 'chrome-icon notifications', href: '#vong-doi', title: 'Tài sản sắp đến hạn',
      'aria-label': due + ' tài sản sắp đến hạn' }, h(Icon, { name: 'bell' }), due ? h('b', null, due > 9 ? '9+' : due) : null),
    h('button', { className: 'chrome-icon chrome-help', type: 'button', title: 'Trợ giúp ứng dụng', 'aria-label': 'Trợ giúp ứng dụng',
      onClick: () => setMobile(true) }, h(Icon, { name: 'help' })),
    h('div', { className: 'account-chip' }, h('span', null, (auth.displayName || auth.username || 'A')[0].toUpperCase()),
      h('div', null, h('strong', null, auth.displayName || auth.username), h('small', null, roleLabels[auth.role] || ''))),
    mobile ? h('dialog', { ref: mobileDialog, onCancel: () => setMobile(false), 'aria-labelledby': 'mobile-title' },
      h('div', { className: 'form-panel' }, h('h2', { id: 'mobile-title' }, 'Ứng dụng di động'),
        h('img', { src: '/api/mobile-qr', width: 144, height: 144, alt: 'Mã QR mở IT Support Demo' }),
        h('p', null, location.hostname === '127.0.0.1' || location.hostname === 'localhost' ?
          'Bản này đang chạy trên máy tính. Điện thoại cần địa chỉ HTTPS của bản triển khai để mở mã QR.' :
          'Mở đường dẫn trên điện thoại rồi chọn Cài ứng dụng hoặc Thêm vào màn hình chính trong menu trình duyệt.'),
        h('div', null, h('button', { className: 'button', onClick: () => setMobile(false) }, 'Đóng')))) : null);
}

function QrLookup({ assets, onScan }) {
  const [value, setValue] = useState('');
  const [recent, setRecent] = useState([]);
  const [error, setError] = useState('');
  const [active, setActive] = useState(false);
  const video = React.useRef(null);
  function lookup(raw) {
    const code = raw.trim().split('#tai-san/').at(-1).trim();
    if (code) {
      setRecent(previous => [code, ...previous.filter(item => item !== code)].slice(0, 10));
      if (onScan) onScan(code);
    }
  }
  useEffect(() => {
    if (!active) return;
    let closed = false, stream, timer;
    async function scan() {
      try {
        if (!window.BarcodeDetector || !navigator.mediaDevices) throw new Error('Trình duyệt này chưa hỗ trợ quét QR bằng camera. Hãy nhập mã thủ công.');
        const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
        if (closed) { stream.getTracks().forEach(track => track.stop()); return; }
        video.current.srcObject = stream;
        async function frame() {
          if (closed) return;
          try {
            const result = video.current.readyState >= 2 ? await detector.detect(video.current) : [];
            if (result.length && !closed) { lookup(result[0].rawValue); setActive(false); return; }
          } catch { /* Keep scanning while the camera settles. */ }
          if (!closed) timer = setTimeout(frame, 220);
        }
        frame();
      } catch (failure) { if (!closed) { setError(failure.message); setActive(false); } }
    }
    scan();
    return () => { closed = true; clearTimeout(timer); stream?.getTracks().forEach(track => track.stop()); };
  }, [active]);
  const asset = recent[0] && assets.find(item => !item.archived &&
    [item.id, item.legacyCode].filter(Boolean).some(code => fold(code) === fold(recent[0])));
  return h(React.Fragment, null, !onScan ? h(Header, { title: 'Quét QR / tra cứu', subtitle: 'Quét tem thiết bị hoặc nhập mã tài sản.' }) : null,
    h('section', { className: 'panel form-panel' },
      h('div', { className: 'actions' }, h('button', { className: 'button primary', onClick: () => { setError(''); setActive(!active); } },
        active ? 'Tắt camera' : 'Mở camera')),
      active ? h('video', { ref: video, autoPlay: true, muted: true, playsInline: true, className: 'scan-video' }) : null,
      h(ErrorMessage, { error }),
      h('form', { className: 'actions', onSubmit: event => { event.preventDefault(); lookup(value); setValue(''); } },
        field('manual-code', 'Mã tài sản', { value, onChange: e => setValue(e.target.value), required: true }),
        h('button', { className: 'button' }, 'Tra cứu')),
      !onScan && asset ? h('div', { className: 'panel form-panel' }, h('h2', null, asset.name),
        h('p', null, [asset.holder, asset.location, asset.status, asset.expiry && date(asset.expiry)].filter(Boolean).join(' · ')),
        h('div', null, h('a', { className: 'button primary', href: href(asset) }, 'Mở chi tiết'))) :
        !onScan && recent.length ? h('div', null, h('p', null, 'Chưa có trong danh sách: ' + recent[0]),
          h('a', { className: 'button', href: '#them?ma-cu=' + encodeURIComponent(recent[0].slice(0, 64)) }, 'Thêm mới')) : null,
      recent.length ? h('div', null, h('h2', null, 'Tra cứu gần đây'), h('ul', null, recent.map(code =>
        h('li', { key: code }, onScan ? code : h('button', { className: 'text-button', onClick: () => lookup(code) }, code))))) : null));
}

function Stocktake({ assets, locations, catalog, today, mutate, roundId }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [parent, setParent] = useState('');
  const [page, setPage] = useState(1);
  const endpoint = '/api/stocktakes' + (roundId ? '/' + roundId : '');
  useEffect(() => {
    let active = true;
    requestJson(endpoint + '?page=' + page).then(result => { if (active) setData(result); },
      failure => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [endpoint, roundId ? 1 : page]);
  async function record(payload) {
    try {
      setError('');
      setData(await mutate(endpoint, 'PUT', payload));
    } catch (failure) { setError(failure.message); }
  }
  const pageButtons = (more) => h('div', { className: 'panel-head' }, h('span', null, 'Trang ' + page),
    h('div', { className: 'actions' }, h('button', { className: 'button', disabled: page <= 1, onClick: () => setPage(page - 1) }, 'Trang trước'),
      h('button', { className: 'button', disabled: !more, onClick: () => setPage(page + 1) }, 'Trang sau')));
  if (roundId && data) {
    const rows = [['matched', 'Khớp'], ['missing', 'Thiếu'], ['extra', 'Ngoài phạm vi']].flatMap(([key, label]) =>
      data[key].map(code => ({ key, label, code, asset: assets.find(item => item.id === code) })));
    return h(React.Fragment, null, h('a', { className: 'breadcrumb', href: '#kiem-ke' }, 'Các đợt kiểm kê'),
      h(Header, { title: data.name, subtitle: date(data.day) + ' · ' + (data.closed ? 'Đã đóng' : 'Đang kiểm kê'),
        action: h('div', { className: 'actions' }, h('a', { className: 'button', href: endpoint + '/excel', download: '' }, 'Xuất Excel'),
          !data.closed ? h('button', { className: 'button primary', onClick: () => { if (window.confirm('Đóng đợt kiểm kê này?')) record({ close: true }); } }, 'Đóng đợt') : null) }),
      h(ErrorMessage, { error }),
      !data.closed ? h(QrLookup, { assets, onScan: code => record({ code }) }) : null,
      h('section', { className: 'panel history' }, h('div', { className: 'panel-head' }, h('div', null,
        h('h2', null, 'Kết quả kiểm kê'), h('p', null, data.matched.length + '/' + data.expected.length + ' khớp · ' + data.missing.length + ' thiếu · ' + data.extra.length + ' ngoài phạm vi')),
        h('progress', { max: Math.max(1, data.expected.length), value: data.matched.length, 'aria-label': 'Tiến độ kiểm kê' })),
        h(DataTable, { headings: ['Nhóm', 'Mã', 'Hồ sơ', 'Xử lý'], rows: rows.slice((page - 1) * 50, page * 50).map(item => ({
          id: item.code, cells: [item.label, item.code, item.asset ? h(AssetLink, { asset: item.asset }) : '—',
            item.asset && !item.asset.archived ? h('a', { className: 'text-button', href: '#sua/' + item.code }, 'Sửa hồ sơ') :
            item.key === 'extra' && !item.asset ? h('a', { className: 'text-button', href: '#them?ma-cu=' + encodeURIComponent(item.code) }, 'Thêm tài sản') : '—']
        })), empty: 'Phạm vi này chưa có tài sản.' }), pageButtons(page * 50 < rows.length)));
  }
  return h(React.Fragment, null, h(Header, { title: 'Kiểm kê', subtitle: 'Đối chiếu tài sản thực tế theo vị trí hoặc loại.',
    action: !roundId ? h('button', { className: 'button primary', onClick: () => setCreating(true) }, 'Tạo đợt') : null }),
    h(ErrorMessage, { error }),
    creating ? h(ModuleForm, { title: 'Tạo đợt kiểm kê', onCancel: () => setCreating(false), onSave: async values => {
      const result = await mutate(endpoint, 'POST', { ...values, locationId: parent ? Number(parent) : null });
      location.hash = '#kiem-ke/' + result.id;
    } }, field('name', 'Tên đợt', { required: true, maxLength: 120 }),
      field('day', 'Ngày kiểm kê', { type: 'date', required: true, defaultValue: today }),
      h(LocationSelect, { label: 'Vị trí', nodes: locations, value: parent, onChange: setParent, empty: 'Tất cả vị trí' }),
      h('label', { className: 'field' }, 'Loại', h('select', { name: 'type' }, h('option', { value: '' }, 'Tất cả loại'),
        catalog.filter(item => isDevice(item.name)).map(item => h('option', { key: item.id }, item.name))))) : null,
    data ? h('section', { className: 'panel' }, h(DataTable, { headings: ['Đợt', 'Ngày', 'Phạm vi', 'Trạng thái'],
      rows: data.items.map(item => ({ id: item.id, cells: [h('a', { href: '#kiem-ke/' + item.id }, item.name), date(item.day), item.total + ' tài sản',
        item.closed ? 'Đã đóng' : 'Đang kiểm kê'] })), empty: 'Chưa có đợt kiểm kê.' }), pageButtons(data.more)) : null);
}

function Reports({ catalog, locations }) {
  const [kind, setKind] = useState('assets');
  const [locationId, setLocationId] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [preset, setPreset] = useState('');
  const [saved, setSaved] = useState(() => {
    try { return JSON.parse(localStorage.getItem('it-report-presets') || '[]'); } catch { return []; }
  });
  async function load(path, nextPage) {
    setError('');
    try { setResult(await requestJson('/api/reports?' + path + '&page=' + nextPage)); setPage(nextPage); }
    catch (failure) { setError(failure.message); }
  }
  return h(React.Fragment, null, h(Header, { title: 'Báo cáo', subtitle: 'Lọc, xem trước và xuất báo cáo Excel.' }),
    h(SummaryStrip,{entries:[['Loại tài sản',catalog.length],['Biểu mẫu đã lưu',saved.length]]}),
    h('form', { className: 'panel form-panel', onSubmit: event => {
      event.preventDefault();
      const path = new URLSearchParams(new FormData(event.currentTarget));
      if (locationId && !['handovers','stocktake'].includes(kind)) path.set('location', locationId);
      setQuery(String(path)); setResult(null); load(String(path), 1);
    } },
    h('div', { className: 'form-grid' },
      h('label', { className: 'field' }, 'Loại báo cáo', h('select', { name: 'kind', value: kind, onChange: event => { setKind(event.target.value); setResult(null); } },
        [['assets', 'Tài sản'], ['warranty', 'Hạn bảo hành / vòng đời'], ['handovers', 'Lịch sử bàn giao'], ['stocktake', 'Kết quả kiểm kê'],
         ['ram', 'RAM dưới ngưỡng'], ['missing', 'Thiếu thông tin']].map(([key,label]) => h('option', { key, value: key }, label)))),
      field('from', 'Từ ngày', { type: 'date' }), field('to', 'Đến ngày', { type: 'date' }),
      !['handovers','stocktake'].includes(kind) ? h(React.Fragment, null,
        h('label', { className: 'field' }, 'Loại tài sản', h('select', { name: 'type' }, h('option', { value: '' }, 'Tất cả'),
          catalog.map(item => h('option', { key: item.id }, item.name)))),
        h('label', { className: 'field' }, 'Trạng thái', h('select', { name: 'status' }, h('option', { value: '' }, 'Tất cả'),
          statuses.map(item => h('option', { key: item }, item)))),
        h(LocationSelect, { nodes: locations, value: locationId, onChange: setLocationId, label: 'Vị trí', empty: 'Tất cả vị trí' })) : null,
      kind === 'ram' ? field('ram', 'RAM nhỏ hơn (GB)', { type: 'number', min: 0, defaultValue: 8, required: true }) : null),
    h(ErrorMessage, { error }),
    h('div', { className: 'actions' }, h('button', { className: 'button primary' }, 'Xem trước'),
      result ? h('a', { className: 'button', href: '/api/reports?' + query + '&format=xlsx', download: '' }, 'Xuất Excel') : null)),
    result || saved.length ? h('section', { className: 'panel form-panel history' }, h('div', { className: 'actions' },
      result ? field('report-preset', 'Tên mẫu báo cáo', { value: preset, maxLength: 60, onChange: e => setPreset(e.target.value) }) : null,
      result ? h('button', { className: 'button', disabled: !preset.trim(), onClick: () => {
        try {
          const name = preset.trim(), updated = [...saved.filter(item => item.name !== name), { name, query }];
          localStorage.setItem('it-report-presets', JSON.stringify(updated)); setSaved(updated); setPreset('');
        } catch { setError('Không lưu được mẫu trong trình duyệt.'); }
      } }, 'Lưu mẫu báo cáo') : null,
      saved.length ? h(Filter, { label: 'Mở mẫu đã lưu', value: '', options: saved.map(item => item.name), onChange: name => {
        const item = saved.find(row => row.name === name);
        if (item) { setQuery(item.query); load(item.query, 1); }
      } }) : null)) : null,
    result ? h('section', { className: 'panel history' },
      h(DataTable, { headings: result.headings, rows: result.rows.map((row, index) => ({ id: index, cells: row.map(specDisplay) })), empty: 'Không có dữ liệu phù hợp.' }),
      h('div', { className: 'panel-head' }, h('span', null, result.total + ' dòng'),
        h('div', { className: 'actions' },
          h('button', { className: 'button', disabled: page <= 1, onClick: () => load(query,page-1) }, 'Trang trước'),
          h('button', { className: 'button', disabled: page * 50 >= result.total, onClick: () => load(query,page+1) }, 'Trang sau')))) : null);
}

function Networks({ networkId, mutate }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null);
  const [page, setPage] = useState(1);
  const route = '/api/networks' + (networkId ? '/' + networkId : '');
  async function load(at = page) {
    try { setData(await requestJson(route + '?page=' + at)); setPage(at); setError(''); }
    catch (failure) { setError(failure.message); }
  }
  useEffect(() => { load(1); }, [networkId]);
  const tone = item => item.assets.length > 1 ? 'red' : item.assets.length ? 'green' : item.reserved ? 'orange' : 'neutral';
  const caption = item => item.assets.length > 1 ? 'Trùng' : item.assets.length ? 'Đang dùng' : item.reserved ? 'Dành riêng' : 'Trống';
  return h(React.Fragment, null,
    networkId ? h('a', { className: 'breadcrumb', href: '#quan-ly-ip' }, 'Các mạng đã đăng ký') : null,
    h(Header, { title: networkId ? data?.network.name || 'Quản lý IP' : 'Quản lý IP',
      subtitle: networkId ? data?.network.cidr : 'Theo dõi IP trong danh mục và các địa chỉ đã dành riêng.',
      action: !networkId ? h('button', { className: 'button primary', onClick: () => setEditing({}) }, 'Thêm mạng') : null }),
    h(ErrorMessage, { error }),
    editing ? h(ModuleForm, { key: editing.ip || 'subnet', title: networkId ? editing.ip : 'Thêm mạng IPv4', onCancel: () => setEditing(null),
      onSave: async values => {
        if (networkId) { await mutate(route, 'PUT', { ip: editing.ip, note: values.note }); setEditing(null); await load(); }
        else { const created = await mutate(route, 'POST', values); location.hash = '#quan-ly-ip/' + created.id; }
      } },
      networkId ? h(React.Fragment, null, h(Badge, { tone: tone(editing) }, caption(editing)),
        editing.assets.map(item => h('a', { className: 'text-button', key: item.id, href: '#tai-san/' + item.id }, item.name)),
        field('note', 'Ghi chú dành riêng', { defaultValue: editing.note, maxLength: 500 }),
        editing.reserved ? h('div', null, h('button', { type: 'button', className: 'text-button danger', onClick: async () => {
          try { await mutate(route, 'DELETE', { ip: editing.ip }); setEditing(null); await load(); }
          catch (failure) { setError(failure.message); }
        } }, 'Bỏ dành riêng')) : null) :
        h('div', { className: 'form-grid' }, field('name', 'Tên mạng', { required: true }),
          field('cidr', 'Dải IPv4 (CIDR)', { required: true, placeholder: '192.0.2.0/24' }))) : null,
    data && networkId ? h('section', { className: 'panel form-panel' },
      h('p', null, data.occupied + '/' + data.total + ' đã dùng hoặc dành riêng. IP trống kế tiếp: ' + (data.available || '—')),
      h('div', { className: 'ip-grid' }, data.items.map(item => h('button', { className: 'text-button ip-tile ' + tone(item),
        key: item.ip, onClick: () => setEditing(item) }, item.ip, h('small', null, caption(item))))),
      h('div', { className: 'actions' }, h('button', { className: 'button', disabled: page <= 1, onClick: () => load(page-1) }, 'Trang trước'),
        h('button', { className: 'button', disabled: page * 50 >= data.total, onClick: () => load(page+1) }, 'Trang sau'))) :
    data ? h('section', { className: 'panel' }, h(DataTable, { headings: ['Tên mạng', 'Dải IPv4'],
      rows: data.items.map(item => ({ id: item.id, cells: [h('a', { className: 'text-button', href: '#quan-ly-ip/' + item.id }, item.name), item.cidr] })),
      empty: 'Chưa có mạng. Thêm một dải IPv4 để bắt đầu.' })) : null);
}

function Suppliers({ mutate }) {
  const [data, setData] = useState([]);
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState('');
  async function load() {
    try { setData((await requestJson('/api/suppliers')).items); setError(''); }
    catch (failure) { setError(failure.message); }
  }
  useEffect(() => { load(); }, []);
  return h(React.Fragment, null, h(Header, { title: 'Nhà cung cấp', subtitle: 'Quản lý thông tin liên hệ và tên dùng trong hồ sơ.',
    action: h('button', { className: 'button primary', onClick: () => setEditing({}) }, 'Thêm nhà cung cấp') }),
    h(ErrorMessage, { error }),
    editing ? h(ModuleForm, { key: editing.id || 'new', title: editing.id ? 'Sửa nhà cung cấp' : 'Thêm nhà cung cấp',
      onCancel: () => setEditing(null), onSave: async values => {
        await mutate('/api/suppliers' + (editing.id ? '/' + editing.id : ''), editing.id ? 'PUT' : 'POST', values);
        setEditing(null); await load();
      } }, h('div', { className: 'form-grid' }, field('name', 'Tên', { required: true, defaultValue: editing.name }),
      field('contact', 'Người liên hệ', { defaultValue: editing.contact }), field('phone', 'Điện thoại', { type: 'tel', defaultValue: editing.phone }),
      field('email', 'Email', { type: 'email', defaultValue: editing.email }))) : null,
    h('section', { className: 'panel' }, h(DataTable, { headings: ['Nhà cung cấp', 'Liên hệ', 'Điện thoại', 'Email', 'Thao tác'],
      rows: data.map(item => ({ id: item.id, cells: [item.name, item.contact || '—', item.phone || '—', item.email || '—',
        h('div', { className: 'row-actions' }, h('button', { className: 'text-button', onClick: () => setEditing(item) }, 'Sửa'),
          h('button', { className: 'text-button danger', onClick: async () => {
            if (!window.confirm('Xóa nhà cung cấp ' + item.name + '?')) return;
            try { await mutate('/api/suppliers/' + item.id, 'DELETE'); await load(); } catch (failure) { setError(failure.message); }
          } }, 'Xóa'))] })), empty: 'Chưa có nhà cung cấp.' })));
}

const menuCatalog = [
  ['#tong-quan','Tổng quan'], ['#tai-san','Tài sản'], ['#kho-it','Kho IT'],
  ['#giao-nhan','Cấp phát / Thu hồi'], ['#vong-doi','Bảo hành / Vòng đời'],
  ['#danh-muc-loai','Danh mục loại'], ['#quet-qr','Quét QR / tra cứu'], ['#kiem-ke','Kiểm kê'],
  ['#in-tem','In tem QR'], ['#tao-tem','Tạo mã vật tư IT'], ['#quan-ly-ip','Quản lý IP'],
  ['#bao-cao','Báo cáo'], ['#nhap','Nhập Excel'],
  ['#mat-khau','Quản lý tài khoản mật khẩu',true], ['#cai-dat','Cài đặt hệ thống',true],
  ['#nguoi-dung','Người dùng và phân quyền',true], ['#nhat-ky','Nhật ký hệ thống',true]
];
const defaultMenu = menuCatalog.map(([route,label]) => ({route,label}));
const navigationGroups = [
  ['#tong-quan'],
  ['#tai-san', '#kho-it', '#giao-nhan', '#vong-doi'],
  ['#danh-muc-loai', '#tao-tem', '#bao-cao'],
  ['#mat-khau', '#cai-dat', '#nguoi-dung', '#nhat-ky']
];
const navigationIcons = {
  '#tong-quan': 'dashboard', '#tai-san': 'device', '#kho-it': 'stock', '#giao-nhan': 'exchange',
  '#vong-doi': 'clock', '#danh-muc-loai': 'catalog', '#tao-tem': 'logo', '#bao-cao': 'chart',
  '#mat-khau': 'key', '#cai-dat': 'settings', '#nguoi-dung': 'users', '#nhat-ky': 'log'
};

function MenuSettings({ data, mutate }) {
  const [items,setItems] = useState(() => data.menu || defaultMenu);
  const [choice,setChoice] = useState('');
  const [notice,setNotice] = useState('');
  const [error,setError] = useState('');
  return h('section',{className:'panel form-panel history'},h('h2',null,'Thanh điều hướng'),
    items.map((item,index) => h('div',{key:item.route,className:'actions'},
      field('menu-'+index,'Tên hiển thị',{value:item.label,maxLength:80,onChange:e=>setItems(current=>current.map(row=>row.route===item.route?{...row,label:e.target.value}:row))}),
      h('button',{className:'button',disabled:!index,onClick:()=>setItems(current=>{const next=[...current];[next[index-1],next[index]]=[next[index],next[index-1]];return next;})},'Đưa lên'),
      h('button',{className:'button danger',onClick:()=>setItems(current=>current.filter(row=>row.route!==item.route))},'Xóa mục'))),
    h('div',{className:'actions'},h('label',{className:'field'},'Chức năng',h('select',{value:choice,onChange:e=>setChoice(e.target.value)},
      h('option',{value:''},'Chọn chức năng'),menuCatalog.filter(([route])=>!items.some(item=>item.route===route)).map(([route,label])=>h('option',{key:route,value:route},label)))),
      h('button',{className:'button',disabled:!choice,onClick:()=>{setItems([...items,defaultMenu.find(item=>item.route===choice)]);setChoice('');}},'Thêm mục'),
      h('button',{className:'button',onClick:()=>setItems(defaultMenu)},'Khôi phục thứ tự mặc định'),
      h('button',{className:'button primary',onClick:async()=>{setError('');setNotice('');try{await mutate('/api/settings/menu','PUT',{items});setNotice('Đã lưu menu.');}catch(e){setError(e.message);}}},'Lưu menu')),
    h(ErrorMessage,{error}),notice?h('p',{role:'status'},notice):null);
}

function SectionSettings({data,mutate}) {
  const [items,setItems]=useState(()=>data.sections||[]);
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const change=(index,key,value)=>setItems(rows=>rows.map((row,i)=>i===index?{...row,[key]:value}:row));
  return h('section',{className:'panel form-panel history'},h('h2',null,'Khối nội dung theo trang'),
    h('p',null,'Thêm, sửa hoặc bỏ khối thông báo và hướng dẫn hiển thị trên từng trang.'),
    items.map((item,index)=>h('div',{className:'form-grid',key:index},
      h('label',{className:'field'},'Trang',h('select',{value:item.page,onChange:e=>change(index,'page',e.target.value)},
        menuCatalog.map(([route,label])=>h('option',{key:route,value:route},label)))),
      field('section-title-'+index,'Tiêu đề',{value:item.title,maxLength:100,onChange:e=>change(index,'title',e.target.value)}),
      field('section-content-'+index,'Nội dung',{value:item.text,maxLength:1500,onChange:e=>change(index,'text',e.target.value)}),
      h('div',null,h('button',{className:'button danger',onClick:()=>setItems(rows=>rows.filter((_,i)=>i!==index))},'Xóa khối')))),
    h(ErrorMessage,{error}),message?h('p',{role:'status'},message):null,
    h('div',{className:'actions'},h('button',{className:'button',onClick:()=>setItems([...items,{page:'#tong-quan',title:'',text:''}])},'Thêm khối'),
      h('button',{className:'button primary',onClick:async()=>{setError('');setMessage('');try{await mutate('/api/settings/sections','PUT',{items});setMessage('Đã lưu.');}catch(e){setError(e.message);}}},'Lưu khối nội dung')));
}

function OptionsAdmin({ mutate }) {
  const [items,setItems]=useState({}),[category,setCategory]=useState('department'),[form,setForm]=useState(null),[error,setError]=useState('');
  const names={department:'Phòng ban',brand:'Nhà sản xuất',os:'Hệ điều hành',unit:'Đơn vị tính',
    location:'Vị trí nhập tay',statusLabel:'Nhãn tình trạng'};
  async function load(){try{setItems((await requestJson('/api/options')).items);}catch(e){setError(e.message);}}
  useEffect(()=>{load();},[]);
  async function save(values){
    const { mode,item }=form;
    await mutate('/api/options',mode==='add'?'POST':mode==='edit'?'PUT':'DELETE',
      {category,value:item?.value||values.name,replacement:mode==='add'?'':values.name});
    setForm(null);await load();
  }
  return h('section',{className:'panel history form-panel'},
    h('div',{className:'actions'},h('h2',null,'Danh mục tùy chọn'),
      h('select',{'aria-label':'Danh mục tùy chọn',value:category,onChange:e=>{setForm(null);setCategory(e.target.value);}},
        Object.entries(names).map(([key,label])=>h('option',{key,value:key},label))),
      h('button',{className:'button primary',onClick:()=>setForm({mode:'add'})},'Thêm mới')),
    h(ErrorMessage,{error}),
    form?h(DialogForm,{title:form.mode==='add'?'Thêm '+names[category]:form.mode==='edit'?'Sửa '+form.item.value:'Xóa '+form.item.value,
      onSave:save,onCancel:()=>setForm(null)},
      form.mode==='remove'?h('p',null,'Đang dùng trong '+form.item.used+' bản ghi. '+(form.item.used?'Chọn một mục để chuyển các liên kết sang.':'Xác nhận để xóa mục.')):null,
      form.mode==='remove'&&form.item.used?h('label',{className:'field'},'Gộp sang',h('select',{name:'name',required:true},
        h('option',{value:''},'Chọn mục'),(items[category]||[]).filter(item=>item.value!==form.item.value).map(item=>h('option',{key:item.value},item.value)))):
        form.mode!=='remove'?field('name','Giá trị',{required:true,maxLength:120,defaultValue:form.item?.value}):null):null,
    h(DataTable,{headings:['Giá trị','Số bản ghi đang dùng','Thao tác'],rows:(items[category]||[]).map(item=>({id:item.value,
      cells:[item.value,item.used,h('div',{className:'row-actions'},h('button',{className:'text-button',onClick:()=>setForm({mode:'edit',item})},'Sửa'),
        h('button',{className:'text-button danger',onClick:()=>setForm({mode:'remove',item})},'Xóa'))]})),empty:'Chưa có giá trị.'}));
}

function CleanupData({ mutate,initialId }) {
  const [items,setItems]=useState(null),[selected,setSelected]=useState([]),[confirm,setConfirm]=useState(false);
  const [result,setResult]=useState(null),[error,setError]=useState(''),[query,setQuery]=useState(initialId||'');
  async function scan(all=false){
    setError('');
    try{setItems((await requestJson('/api/settings/cleanup'+(all?'?all=1':''))).items);setSelected([]);}
    catch(e){setError(e.message);}
  }
  useEffect(()=>{if(initialId){setQuery(initialId);scan(true);}},[initialId]);
  const rows=(items||[]).filter(item=>fold(item.id+' '+item.name).includes(fold(query.trim())));
  async function purge(values){
    const response=await mutate('/api/settings/cleanup','POST',{ids:selected,confirm:values.confirm,resetCounter:values.resetCounter==='yes'});
    setResult(response);setConfirm(false);await scan(true);
  }
  async function mark(item){
    try{
      await mutate('/api/settings/cleanup/mark','PUT',{id:item.id,marked:item.reason!=='Đã đánh dấu'});
      await scan(true);
    }catch(e){setError(e.message);}
  }
  return h('details',{className:'panel form-panel history',open:initialId?true:undefined},h('summary',null,'Dọn dữ liệu'),
    h(ErrorMessage,{error}),
    h('div',{className:'actions'},
      h('button',{className:'button',onClick:()=>{setQuery('');scan();}},'Quét dữ liệu mẫu'),
      h('button',{className:'button',onClick:()=>scan(true)},'Xem toàn bộ hồ sơ'),
      field('cleanup-query','Tìm hồ sơ',{type:'search',value:query,onChange:e=>setQuery(e.target.value)})),
    result?h('section',{'aria-live':'polite'},h('p',null,'Đã sao lưu: '+result.backup),
      h(DataTable,{headings:['Bảng dữ liệu','Số bản ghi xử lý'],rows:Object.entries(result.counts).map(([key,value])=>({id:key,cells:[key,value]})),empty:''})):null,
    items?h(DataTable,{headings:['Chọn','Mã','Tên','Lý do','Tình trạng','Thao tác'],rows:rows.map(item=>({id:item.id,cells:[
      h('input',{type:'checkbox','aria-label':'Chọn '+item.name,checked:selected.includes(item.id),onChange:e=>setSelected(current=>
        e.target.checked?[...current,item.id]:current.filter(id=>id!==item.id))}),item.id,item.name,item.reason,item.archived?'Đã lưu trữ':'Đang theo dõi',
      h('button',{className:'text-button',onClick:()=>mark(item)},item.reason==='Đã đánh dấu'?'Bỏ đánh dấu':'Đánh dấu mẫu')]})),
      empty:'Không tìm thấy hồ sơ phù hợp.'}):null,
    h('button',{className:'button danger',disabled:!selected.length,onClick:()=>setConfirm(true)},'Xóa vĩnh viễn đã chọn'),
    confirm?h(DialogForm,{title:'Xóa vĩnh viễn '+selected.length+' hồ sơ',onSave:purge,onCancel:()=>setConfirm(false)},
      h('p',null,'Hệ thống sẽ sao lưu rồi xóa '+selected.map(id=>items.find(item=>item.id===id)?.name||id).join(', ')+' cùng dữ liệu liên quan.'),
      field('confirm','Gõ XOA để xác nhận',{required:true,pattern:'XOA',autoComplete:'off'}),
      h('label',{className:'check'},h('input',{type:'checkbox',name:'resetCounter',value:'yes'}),'Đặt lại bộ đếm mã tự động')):null);
}

function Settings({ data, mutate, auth, cleanupId }) {
  const [notice, setNotice] = useState('');
  const [telegram, setTelegram] = useState(null);
  useEffect(() => {
    requestJson('/api/settings/telegram').then(setTelegram, failure => setNotice(failure.message));
  }, []);
  return h(React.Fragment, null, h(Header, { title: 'Cài đặt hệ thống', subtitle: 'Cấu hình nhận diện, sinh mã và sao lưu SQLite.' }),
    h(SummaryStrip,{entries:[['Mốc nhắc hạn',data.reminderDays.length],['Khối nội dung',data.sections?.length||0],
      ['Nhân viên đang hoạt động',data.employeeNames?.length||0]]}),
    h(ModuleForm, { key: data.assetCodeFormat + data.company + data.reminderDays.join(','), title: 'Thiết lập chung',
      onCancel: () => { location.hash = '#tong-quan'; }, onSave: async values => {
        await mutate('/api/settings', 'PUT', { ...values, dailyBackup: values.dailyBackup === 'yes',
          reminderDays: values.reminderDays.split(',').map(value => Number(value.trim())) });
        setNotice('Đã lưu cài đặt.');
      } },
      h('div', { className: 'form-grid' }, field('company', 'Tên công ty trên tem', { required: true, defaultValue: data.company }),
        field('codeFormat', 'Mẫu mã tài sản', { required: true, defaultValue: data.assetCodeFormat }),
        field('reminderDays', 'Các mốc nhắc hạn (cách nhau bằng dấu phẩy)', { required: true, defaultValue: data.reminderDays.join(', ') })),
      h('label', { className: 'check' }, h('input', { name: 'dailyBackup', type: 'checkbox', defaultChecked: data.dailyBackup, value: 'yes' }), 'Sao lưu hằng ngày, giữ 14 bản'),
      notice ? h('p', { role: 'status' }, notice) : null),
    h('section', { className: 'panel form-panel' }, h('h2', null, 'Sao lưu cơ sở dữ liệu'),
      h('p', null, 'Bản sao có dữ liệu nội bộ và được tải trực tiếp về máy của bạn.'),
      h('div', null, h('a', { className: 'button', href: '/api/settings/backup', download: '' }, 'Tải bản sao SQLite'))),
    auth.username === 'admin' ? h('details', { className: 'panel form-panel history' },
      h('summary', null, 'Khôi phục bản sao SQLite'),
      h('p', null, 'Thao tác sẽ thay thế dữ liệu hiện tại. Web sẽ giữ một bản trước khi khôi phục, tắt cấu hình Telegram, thu hồi token agent và yêu cầu đăng nhập lại.'),
      h('form', { className: 'form-panel', onSubmit: async event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        if (!window.confirm('Khôi phục dữ liệu từ bản sao đã chọn?')) return;
        try { await mutate('/api/settings/restore', 'POST', form); }
        catch (failure) { setNotice(failure.message); }
      } }, field('file', 'Bản sao do web tạo', { type: 'file', accept: '.sqlite3', required: true }),
        field('confirm', 'Nhập KHOI PHUC để xác nhận', { required: true, pattern: 'KHOI PHUC' }),
        h('div', null, h('button', { className: 'button danger' }, 'Khôi phục bản sao')))) : null,
    h(MenuSettings,{data,mutate}),
    h(SectionSettings,{data,mutate}),
    data.warehouseV2?h(OptionsAdmin,{mutate}):null,
    data.warehouseV2?h(CleanupData,{mutate,initialId:cleanupId}):null,
    h('details',{className:'panel form-panel history'},h('summary',null,'Quản lý nhân viên'),h(Employees,{mutate,canEdit:true,embedded:true})),
    telegram ? h(ModuleForm, { title: 'Telegram', key: telegram.chat + telegram.enabled, onCancel: () => { location.hash = '#tong-quan'; },
      onSave: async values => {
        setTelegram(await mutate('/api/settings/telegram', 'PUT', { ...values, enabled: values.enabled === 'yes' }));
        setNotice('Đã lưu cấu hình Telegram.');
      } }, h('div', { className: 'form-grid' },
        field('token', telegram.configured ? 'Bot token (để trống để giữ)' : 'Bot token', { type: 'password', autoComplete: 'off' }),
        field('chat', 'Chat ID', { defaultValue: telegram.chat })),
      h('label', { className: 'check' }, h('input', { type: 'checkbox', name: 'enabled', value: 'yes', defaultChecked: telegram.enabled }), 'Bật nhắc tự động'),
      telegram.configured ? h('div', null, h('button', { type: 'button', className: 'button', onClick: async () => {
        if (!window.confirm('Gửi tin kiểm tra đến chat Telegram đã cấu hình?')) return;
        try { await mutate('/api/settings/telegram/test', 'POST'); setNotice('Đã gửi tin kiểm tra.'); }
        catch (failure) { setNotice(failure.message); }
      } }, 'Gửi tin thử')) : null) : null);
}

function Accounts({ mutate, currentUser, canDelete }) {
  const [accounts, setAccounts] = useState([]);
  const [selected, setSelected] = useState(null);
  const [error, setError] = useState('');
  async function load() {
    try { setAccounts((await requestJson('/api/accounts')).items); setError(''); }
    catch (failure) { setError(failure.message); }
  }
  useEffect(() => { load(); }, []);
  async function remove(item) {
    if(!window.confirm('Xóa tài khoản '+item.username+'?'))return;
    try{await mutate('/api/accounts/'+encodeURIComponent(item.username),'DELETE');await load();}
    catch(e){setError(e.message);}
  }
  return h(React.Fragment, null, h(Header, { title: 'Người dùng và phân quyền', subtitle: 'Quản lý tài khoản đăng nhập ứng dụng.',
    action: h('button', { className: 'button primary', onClick: () => setSelected({}) }, 'Thêm tài khoản') }),
    h(SummaryStrip,{entries:Object.entries(roleLabels).map(([key,label])=>[label,accounts.filter(item=>item.role===key).length])}),
    h(ErrorMessage, { error }),
    selected ? h(ModuleForm, { key: selected.username || 'new', title: selected.username ? 'Sửa tài khoản' : 'Thêm tài khoản',
      onCancel: () => setSelected(null), onSave: async values => {
        await mutate('/api/accounts' + (selected.username ? '/' + selected.username : ''), selected.username ? 'PUT' : 'POST',
          { ...values, locked: values.locked === 'yes' });
        setSelected(null); await load();
      } }, h('div', { className: 'form-grid' },
      field('username', 'Tài khoản', { required: true, minLength: 3, maxLength: 40, readOnly: !!selected.username, defaultValue: selected.username }),
      field('displayName', 'Tên hiển thị', { required: true, defaultValue: selected.display_name }),
      field('password', selected.username ? 'Mật khẩu mới (tùy chọn)' : 'Mật khẩu', { type: 'password', minLength: 12, maxLength: 128, autoComplete: 'new-password', required: !selected.username }),
      h('label', { className: 'field' }, 'Vai trò', h('select', { name: 'role', defaultValue: selected.role || 'viewer' },
        Object.entries(roleLabels).map(([value, title]) => h('option', { key: value, value }, title)))),
      h('label', { className: 'check' }, h('input', { name: 'locked', type: 'checkbox', value: 'yes', defaultChecked: !!selected.locked }), 'Khóa đăng nhập'))) : null,
    h('section', { className: 'panel' }, h(DataTable, { headings: ['Tài khoản', 'Tên hiển thị', 'Vai trò', 'Trạng thái', 'Thao tác'],
      rows: accounts.map(item => ({ id: item.username, cells: [item.username, item.display_name, roleLabels[item.role], item.locked ? 'Đã khóa' : 'Hoạt động',
        item.username !== 'admin' && item.username !== currentUser ? h('div',{className:'row-actions'},
          h('button', { className: 'text-button', onClick: () => setSelected(item) }, 'Sửa'),
          canDelete?h('button',{className:'text-button danger',onClick:()=>remove(item)},'Xóa'):null) : '—'] })),
      empty: 'Chưa tải được danh sách tài khoản.' })),
    h('section', { className: 'panel history' }, h('div', { className: 'panel-head' }, h('h2', null, 'Ma trận quyền')),
      h(DataTable, { headings: ['Vai trò', 'Tra cứu', 'Thêm và sửa nghiệp vụ', 'Xóa', 'Cài đặt và phân quyền'],
        rows: [{ id: 'admin', cells: ['Admin', 'Có', 'Có', 'Có', 'Có'] }, { id: 'tech', cells: ['Kỹ thuật', 'Có', 'Có', 'Không', 'Không'] },
          { id: 'viewer', cells: ['Chỉ xem', 'Có', 'Không', 'Không', 'Không'] }], empty: '' })));
}

function Labels({ assets, catalog, locations, downloadPdf, material }) {
  const [maintenance,setMaintenance]=useState('');
  const [printed, setPrinted] = useState([]);
  const [query, setQuery] = useState('');
  const [type, setType] = useState('');
  const [point, setPoint] = useState('');
  const [skip, setSkip] = useState(false);
  const [selected, setSelected] = useState([]);
  const [layout, setLayout] = useState(material?'material':'a4');
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function load() {
    try { setPrinted((await requestJson('/api/labels/printed')).ids); }
    catch (failure) { setError(failure.message); }
  }
  useEffect(() => { load(); }, []);
  const available = assets.filter(asset => !asset.archived && isDevice(asset.type) && (!type || asset.type === type) &&
    (!skip || !printed.includes(asset.id)) && (!point || asset.locationId === Number(point) || asset.locationAncestors?.includes(Number(point))) &&
    fold(assetSearch(asset)).includes(fold(query)));
  const current = Math.min(page, Math.max(1, Math.ceil(available.length/50)));
  const rows = available.slice((current-1)*50,current*50);
  const items = assets.filter(asset => selected.includes(asset.id) && (!skip || !printed.includes(asset.id)));
  return h(React.Fragment, null, h(Header, { title: material?'Tạo mã vật tư IT':'In tem QR', subtitle: 'Chọn thiết bị, xem mẫu tem rồi tải PDF.' }),
    h(SummaryStrip,{entries:[['Phù hợp bộ lọc',available.length],['Đã chọn',items.length],['Đã tạo tem',printed.length]]}),
    h('section', { className: 'panel form-panel' },
      h('div', { className: 'form-grid' },
        field('label-query', 'Tìm thiết bị', { type: 'search', value: query, onChange: e => { setQuery(e.target.value); setPage(1); } }),
        h(Filter, { label: 'Loại', value: type, options: catalog.filter(item => isDevice(item.name)).map(item => item.name), onChange: v => { setType(v); setPage(1); } }),
        h(LocationSelect, { nodes: locations, label: 'Vị trí', value: point, empty: 'Tất cả vị trí', onChange: v => { setPoint(v); setPage(1); } }),
        h('label', { className: 'field' }, 'Khổ tem', h('select', { value: layout, onChange: e => setLayout(e.target.value) },
          (material?[['material','Tem quản lý tài sản A4']]:[['a4','A4 3×8'],['a4-dense','A4 5×13'],['single','50×30 mm']]).map(([key,title]) => h('option', { key,value:key }, title)))),
        material ? field('maintenance','Ngày bảo trì',{type:'date',value:maintenance,onChange:e=>setMaintenance(e.target.value)}) : null,
        h('label', { className: 'check' }, h('input', { type: 'checkbox', checked: skip, onChange: e => { setSkip(e.target.checked); setPage(1); } }), 'Bỏ qua thiết bị từng tạo tem')),
      h(ErrorMessage, { error }),
      h('div', { className: 'actions' }, h('button', { className: 'button', onClick: () => setSelected([...new Set([...selected, ...rows.map(asset => asset.id)])].slice(0,250)) }, 'Chọn cả trang'),
        h('button', { className: 'button', onClick: () => setSelected([]) }, 'Bỏ chọn'),
        h('button', { className: 'button primary', disabled: busy || !items.length, onClick: async () => {
          setBusy(true); setError('');
          try { await downloadPdf(items.map(asset => asset.id),layout,skip,maintenance); await load(); }
          catch (failure) { setError(failure.message); } finally { setBusy(false); }
        } }, 'Tải PDF (' + items.length + ')')),
      items[0] && material ? h('div',{className:'label-preview'},h('div',null,h('strong',null,'TEM QUẢN LÝ TÀI SẢN IT'),
        h('p',null,'Mã CCDC: '+items[0].id),h('p',null,'Bộ phận sử dụng: '+(items[0].holderDepartment||'—')),
        h('p',null,'Ngày cấp: '+date(items[0].assignedDate)),h('p',null,'Hạn BH: '+date(items[0].expiry)),h('p',null,'Ngày bảo trì: '+date(maintenance)))) :
      items[0] ? h('div', { className: 'label-preview' }, h('img', { src: '/api/assets/' + items[0].id + '/qr', width: 80, height: 80, alt: 'Mẫu mã QR' }),
        h('div', null, h('strong', null, items[0].id), h('p', null, items[0].name))) : null),
    h('section', { className: 'panel history' }, h(DataTable, { headings: ['Chọn', 'Tài sản', 'Vị trí', 'Tem'],
      rows: rows.map(asset => ({ id: asset.id, cells: [h('input', { type: 'checkbox', 'aria-label': 'Chọn ' + asset.id,
        checked: selected.includes(asset.id), disabled: selected.length >= 250 && !selected.includes(asset.id),
        onChange: e => setSelected(previous => e.target.checked ? [...previous, asset.id] : previous.filter(id => id !== asset.id)) }),
        h(AssetLink, { asset }), asset.location || '—', printed.includes(asset.id) ? 'Đã tạo' : 'Chưa tạo'] })), empty: 'Không có thiết bị phù hợp.' }),
      h('div', { className: 'panel-head actions' },
        h('button', { className: 'button', disabled: current <= 1, onClick: () => setPage(current-1) }, 'Trang trước'),
        h('button', { className: 'button', disabled: current*50 >= available.length, onClick: () => setPage(current+1) }, 'Trang sau'))));
}

function Employees({ mutate, canEdit, embedded }) {
  const [items, setItems] = useState([]);
  const [selected, setSelected] = useState(null);
  const [error, setError] = useState('');
  async function load() {
    try { setItems((await requestJson('/api/employees')).items); setError(''); }
    catch (failure) { setError(failure.message); }
  }
  useEffect(() => { load(); }, []);
  return h(React.Fragment, null, h(Header, { title: 'Danh mục nhân viên', subtitle: 'Danh sách người nhận thiết bị và phòng ban.',
    action: canEdit ? h('button', { className: 'button primary', onClick: () => setSelected({}) }, 'Thêm nhân viên') : null }),
    h(ErrorMessage, { error }),
    selected ? h(ModuleForm, { key: selected.id || 'new', title: selected.id ? 'Sửa nhân viên' : 'Thêm nhân viên',
      onCancel: () => setSelected(null), onSave: async values => {
        await mutate('/api/employees' + (selected.id ? '/' + selected.id : ''), selected.id ? 'PUT' : 'POST',
          { name: values.name, department: values.department, active: values.active === 'yes' });
        setSelected(null); await load();
      } }, h('div', { className: 'form-grid' }, field('name', 'Tên nhân viên', { required: true, maxLength: 200, defaultValue: selected.name }),
        field('department', 'Phòng ban', { maxLength: 120, defaultValue: selected.department }),
        h('label', { className: 'check' }, h('input', { name: 'active', type: 'checkbox', value: 'yes', defaultChecked: selected.active !== 0 }), 'Đang làm việc'))) : null,
    h('section', { className: 'panel' }, h(DataTable, { headings: ['Tên', 'Phòng ban', 'Tình trạng', 'Thao tác'],
      rows: items.map(item => ({ id: item.id, cells: [item.name, item.department || '—', item.active ? 'Đang làm việc' : 'Ngừng sử dụng',
        canEdit ? h('div',{className:'row-actions'},h('button', { className: 'text-button', onClick: () => setSelected(item) }, 'Sửa'),
          embedded&&item.active?h('button',{className:'text-button danger',onClick:async()=>{if(window.confirm('Ngừng sử dụng nhân viên này?'))try{await mutate('/api/employees/'+item.id,'DELETE');await load();}catch(e){setError(e.message);}}},'Xóa khỏi danh sách cấp phát'):null) : '—'] })), empty: 'Chưa có nhân viên trong danh mục.' })));
}

function Vault({mutate}) {
  const [items,setItems]=useState([]);
  const [editing,setEditing]=useState(null);
  const [secret,setSecret]=useState(null);
  const [error,setError]=useState('');
  const path='/api/settings/vault';
  async function load(){try{setItems((await requestJson(path)).items);}catch(e){setError(e.message);}}
  useEffect(()=>{load();},[]);
  useEffect(()=>{if(secret){const timer=setTimeout(()=>setSecret(null),20000);return ()=>clearTimeout(timer);}},[secret]);
  return h(React.Fragment,null,h(Header,{title:'Quản lý tài khoản mật khẩu',subtitle:'Lưu thông tin Wi-Fi, camera và dịch vụ nội bộ.',
    action:h('button',{className:'button primary',onClick:()=>setEditing({})},'Thêm tài khoản')}),
    h(SummaryStrip,{entries:[['Mục đã lưu',items.length],['Nhóm',new Set(items.map(item=>item.category)).size]]}),
    h(ErrorMessage,{error}),
    editing?h(ModuleForm,{key:editing.id||'new',title:editing.id?'Sửa tài khoản':'Thêm tài khoản',onCancel:()=>setEditing(null),onSave:async values=>{
      await mutate(path+(editing.id?'/'+editing.id:''),editing.id?'PUT':'POST',values);setEditing(null);setSecret(null);await load();
    }},field('title','Tên thiết bị hoặc dịch vụ',{required:true,defaultValue:editing.title}),
      field('category','Nhóm',{required:true,defaultValue:editing.category,placeholder:'Wi-Fi, Camera, NAS…'}),
      field('account','Tên đăng nhập',{defaultValue:editing.account}),
      field('password',editing.id?'Mật khẩu mới (trống để giữ)':'Mật khẩu',{type:'password',required:!editing.id,autoComplete:'new-password'})):null,
    h('section',{className:'panel'},h(DataTable,{headings:['Tên','Nhóm','Tài khoản','Mật khẩu','Thao tác'],rows:items.map(item=>({id:item.id,
      cells:[item.title,item.category,item.account||'—',secret?.id===item.id?secret.password:'••••••••',h('div',{className:'row-actions'},
        h('button',{className:'text-button',onClick:async()=>{if(secret?.id===item.id){setSecret(null);return;}try{setSecret({id:item.id,...await requestJson(path+'/'+item.id)});}catch(e){setError(e.message);}}},secret?.id===item.id?'Ẩn':'Hiện'),
        h('button',{className:'text-button',onClick:()=>setEditing(item)},'Sửa'),
        h('button',{className:'text-button danger',onClick:async()=>{if(window.confirm('Xóa mục '+item.title+'?'))try{await mutate(path+'/'+item.id,'DELETE');setSecret(null);await load();}catch(e){setError(e.message);}}},'Xóa'))]})),empty:'Chưa lưu tài khoản nào.'})));
}

function SummaryStrip({ entries }) {
  const chips = entries.map(([name,value,action]) => h(action?'button':'span',{key:name,className:'metric-chip',type:action?'button':undefined,onClick:action},
    name,' ',h('strong',null,value)));
  return chips.length?h('section',{className:'summary-strip','aria-label':'Tóm tắt'},
    h('div',{className:'summary-chips'},chips.slice(0,6)),
    chips.length>6?h('details',{className:'summary-more'},h('summary',null,'Xem tất cả'),h('div',{className:'panel'},chips)):null):null;
}

function DialogForm({ title,onSave,onCancel,children }) {
  const ref=React.useRef(null);
  useEffect(()=>{ref.current?.showModal();},[]);
  return h('dialog',{ref,onCancel,'aria-label':title,className:'management-dialog'},h(ModuleForm,{title,onSave,onCancel},children));
}

function OptionField({ name,label,category,defaultValue,enabled,role,mutate,maxLength=120 }) {
  const listId=React.useId();
  const [value,setValue]=useState(defaultValue||''),[items,setItems]=useState([]),[adding,setAdding]=useState(false);
  const [draft,setDraft]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  useEffect(()=>{
    if(!enabled)return;
    let active=true;
    requestJson('/api/options').then(data=>{if(active)setItems(data.items[category]||[]);},()=>{});
    return()=>{active=false;};
  },[enabled,category]);
  async function add(){
    const next=draft.trim();
    if(!next)return;
    setBusy(true);setError('');
    try{
      await mutate('/api/options','POST',{category,value:next});
      setItems(current=>[...current.filter(item=>item.value!==next),{value:next}]);setValue(next);
      setAdding(false);setDraft('');
    }catch(e){setError(e.message);}finally{setBusy(false);}
  }
  return h('div',{className:'option-field'},
    field(name,label,{value,onChange:e=>setValue(e.target.value),list:listId,maxLength}),
    h('datalist',{id:listId},items.map(item=>h('option',{key:item.value,value:item.value}))),
    enabled&&role==='admin'?h('button',{className:'text-button',type:'button',onClick:()=>setAdding(!adding)},adding?'Đóng':'+ Thêm mới'):null,
    adding?h('div',{className:'actions'},
      h('input',{value:draft,placeholder:'Giá trị mới','aria-label':label+' mới',maxLength,onChange:e=>setDraft(e.target.value)}),
      h('button',{className:'button',type:'button',disabled:busy||!draft.trim(),onClick:add},'Lưu tùy chọn'),h(ErrorMessage,{error})):null);
}

function QuickType({ role,enabled,mutate,onPick }) {
  const [open,setOpen]=useState(false),[name,setName]=useState(''),[code,setCode]=useState(''),[error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  if(!enabled||role!=='admin')return null;
  async function add(){
    setBusy(true);setError('');
    try{
      await mutate('/api/types','POST',{name:name.trim(),code:code.trim(),fields:[]});
      onPick(name.trim());setOpen(false);setName('');setCode('');
    }catch(e){setError(e.message);}finally{setBusy(false);}
  }
  return h('div',{className:'option-field'},h('button',{className:'text-button',type:'button',onClick:()=>setOpen(!open)},open?'Đóng':'+ Thêm loại'),
    open?h('div',{className:'actions'},h('input',{'aria-label':'Tên loại mới',placeholder:'Tên loại',value:name,maxLength:100,onChange:e=>setName(e.target.value)}),
      h('input',{'aria-label':'Ký hiệu loại mới',placeholder:'Ký hiệu',value:code,maxLength:6,onChange:e=>setCode(e.target.value)}),
      h('button',{type:'button',className:'button',disabled:busy||!name.trim()||!/^[A-Za-z0-9]{2,6}$/.test(code.trim()),onClick:add},'Lưu loại'),
      h(ErrorMessage,{error})):null);
}

function WarehouseImport({ auth,mutate,onComplete,catalog }) {
  const [file,setFile]=useState(null),[choices,setChoices]=useState({}),[preview,setPreview]=useState(null);
  const [legacy,setLegacy]=useState(null),[selected,setSelected]=useState([]),[error,setError]=useState('');
  const [legacyVersion,setLegacyVersion]=useState('');
  const [notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[ready,setReady]=useState(false);
  const [reconcile,setReconcile]=useState(false);
  async function perform(action) {
    setBusy(true);setError('');setNotice('');
    try {
      if(action==='legacy'){
        const response=await requestJson('/api/warehouse/convert');
        setLegacy(response.items);setLegacyVersion(response.version);setSelected([]);
      }else if(action==='convert'){
        const result=await mutate('/api/warehouse/convert','POST',{ids:selected,confirm:true,version:legacyVersion});
        setNotice('Đã chuyển '+result.moved+' mặt hàng. Bản sao lưu: '+result.backup);
        setLegacy(null);setSelected([]);await onComplete();
      }else{
        const body=new FormData();
        body.append('file',file);body.append('mode',action);body.append('choices',JSON.stringify(choices));
        if(reconcile)body.append('reconcile','1');
        if(action==='commit')body.append('version',preview.version);
        const result=action==='preview'?await requestJson('/api/warehouse/import',{method:'POST',headers:{'X-CSRF-Token':auth.csrf},body}):
          await mutate('/api/warehouse/import','POST',body);
        setPreview(result);setReady(action==='preview');
        if(action==='commit'){setNotice('Đã nhập Kho IT.');await onComplete();}
      }
    }catch(failure){setError(failure.message);}finally{setBusy(false);}
  }
  const classify=(name,value,empty=false)=>h('select',{'aria-label':name,value,onChange:e=>{
    setChoices(name==='Cả tệp'?{...choices,'*':{kind:e.target.value}}:
      {...choices,[name]:{...choices[name],kind:e.target.value}});setReady(false);
  }},empty?h('option',{value:''},'Tự nhận theo mã / serial'):null,
  h('option',{value:'lot'},'Theo số lượng'),h('option',{value:'device'},'Thiết bị có mã'));
  return h('details',{className:'panel form-panel history'},h('summary',null,'Nhập Excel / Chuyển loại'),
    h(ErrorMessage,{error}),notice?h('p',{role:'status'},notice):null,
    h('div',{className:'actions'},
      field('warehouse-file','Tệp Kho IT',{type:'file',accept:'.xlsx',onChange:e=>{setFile(e.target.files[0]);setPreview(null);setChoices({});setReady(false);}}),
      h('label',{className:'field'},'Phân loại cả tệp',classify('Cả tệp',choices['*']?.kind||'',true)),
      auth.role==='admin'?h('label',{className:'check'},h('input',{type:'checkbox',checked:reconcile,
        onChange:e=>{setReconcile(e.target.checked);setReady(false);}}),'Đối chiếu và cập nhật số lượng đã có'):null,
      h('button',{className:'button',disabled:busy||!file,onClick:()=>perform('preview')},'Xem trước khi nhập'),
      auth.role==='admin'?h('button',{className:'button',disabled:busy,onClick:()=>perform('legacy')},'Xem trước chuyển loại'):null),
    preview?h(React.Fragment,null,
      h('p',{role:'status'},'Thêm '+preview.added+' · Cập nhật '+preview.updated+' · Bỏ qua '+preview.skipped),
      h(DataTable,{headings:['Dòng','Tên','Loại','Số lượng','Cách theo dõi','Kết quả'],rows:preview.rows.map(item=>({id:item.row,
        cells:[item.row,item.name,
          h('select',{'aria-label':'Loại '+item.row,value:choices[item.row]?.type||item.type,onChange:e=>{
            setChoices({...choices,[item.row]:{...choices[item.row],type:e.target.value}});setReady(false);
          }},!catalog.some(entry=>entry.name===item.type)?h('option',{value:item.type},item.type):null,
          catalog.filter(entry=>isDevice(entry.name)).map(entry=>h('option',{key:entry.name},entry.name))),
          item.previousQuantity!==undefined?item.previousQuantity+' → '+item.quantity:item.quantity??'—',
          classify(item.row,choices[item.row]?.kind||choices['*']?.kind||item.kind),item.reason||'Hợp lệ']})),
        empty:'Không có dòng phù hợp.'}),
      h('button',{className:'button primary',disabled:busy||!ready||!(preview.added||preview.updated),onClick:()=>perform('commit')},'Xác nhận nhập')):null,
    legacy?h(React.Fragment,null,h(DataTable,{headings:['Chọn','Mặt hàng','Tồn','Ghi chú'],rows:legacy.map(item=>({id:item.id,cells:[
      h('input',{type:'checkbox','aria-label':'Chọn '+item.name,checked:selected.includes(item.id),
        onChange:e=>setSelected(current=>e.target.checked?[...current,item.id]:current.filter(id=>id!==item.id))}),item.name,item.quantity,item.note]})),
      empty:'Không còn mặt hàng cần chuyển.'}),
      legacy.length?h('div',{className:'actions'},h('button',{className:'button',onClick:()=>setSelected(legacy.map(item=>item.id))},'Chọn tất cả'),
        h('button',{className:'button primary',disabled:busy||!selected.length,onClick:()=>{
          if(window.confirm('Chuyển '+selected.length+' dòng và giữ lịch sử cấp phát?'))perform('convert');
        }},'Xác nhận chuyển loại')):null):null);
}

function DepartmentIssueSummary({items,error}) {
  const grouped=new Map();
  for(const item of items||[]){
    if(item.voided)continue;
    const department=(item.department||'').trim()||'Chưa phân phòng';
    const deptKey=fold(department).replace(/\s+/g,'');
    const group=grouped.get(deptKey)||{department,total:0,products:new Map()};
    if(department.length>group.department.length)group.department=department;
    const name=item.name.trim().replace(/\s+/g,' ');
    const productKey=fold(name);
    const product=group.products.get(productKey)||{name,quantity:0};
    product.quantity+=item.quantity;
    group.total+=item.quantity;
    group.products.set(productKey,product);
    grouped.set(deptKey,group);
  }
  const groups=[...grouped].sort(([,first],[,second])=>first.department.localeCompare(second.department,'vi'));
  const productList=products=>h('ul',null,products.map(({name,quantity})=>
    h('li',{key:name},h('span',null,name),h('b',null,'×'+quantity))));
  return h('section',{className:'panel issue-departments','aria-labelledby':'issue-departments-title'},
    h('div',{className:'panel-head'},h('h2',{id:'issue-departments-title'},'Đã cấp theo phòng ban')),
    h(ErrorMessage,{error}),
    groups.length?h('div',{className:'issue-department-grid'},groups.map(([key,{department,total,products}])=>{
      const ordered=[...products.values()].sort((a,b)=>b.quantity-a.quantity||a.name.localeCompare(b.name,'vi'));
      return h('article',{key,className:'issue-department'},
        h('h3',null,department,h('span',null,total,' đơn vị')),
        productList(ordered.slice(0,3)),
        ordered.length>3?h('details',null,h('summary',null,'Xem thêm '+(ordered.length-3)+' loại'),productList(ordered.slice(3))):null);
    })):(!error?h('p',{className:'issue-department-empty'},items?'Chưa có lượt cấp phát.':'Đang tải số liệu cấp phát…'):null));
}

function WarehouseHistory({ today,mutate,role,people,summaryOnly=false,legacyItems,onLegacyReload }) {
  const [data,setData]=useState(null),[active,setActive]=useState(null),[error,setError]=useState('');
  const [query,setQuery]=useState('');
  const [department,setDepartment]=useState([]),[holder,setHolder]=useState([]),[type,setType]=useState([]);
  const [status,setStatus]=useState([]),[from,setFrom]=useState(''),[to,setTo]=useState('');
  async function load(){
    if(onLegacyReload){await onLegacyReload();return;}
    try{setData((await requestJson('/api/warehouse/history')).items);setError('');}catch(e){setError(e.message);}
  }
  useEffect(()=>{if(!onLegacyReload)load();},[]);
  const items=legacyItems?legacyItems.map(item=>({...item,key:'cu-'+item.id,source:'legacy',type:'Vật tư kho cũ'})):data||[];
  const state=item=>item.voided?'Đã hủy':item.source==='excel'?'Đã ghi lịch sử':
    item.returned===item.quantity?'Đã thu hồi':item.returned>0?'Đã trả một phần':'Đang sử dụng';
  const needle=fold(query.trim());
  const records=items.filter(item=>(!department.length||department.includes(item.department))&&(!holder.length||holder.includes(item.holder))&&
    (!type.length||type.includes(item.type))&&(!status.length||status.includes(state(item)))&&(!from||item.issued_on>=from)&&(!to||item.issued_on<=to)&&
    (!needle||fold([item.name,item.code,item.holder,item.department,item.note].join(' ')).includes(needle)));
  const departments=[...new Set(items.map(item=>item.department).filter(Boolean))];
  const summary=[['Lượt thu hồi trong tháng',items.filter(item=>!item.voided&&item.returned_on?.slice(0,7)===today.slice(0,7)).length]];
  const labels=['STT Excel','Thiết bị / vật tư','Mã / serial','Loại','Số lượng','Người nhận','Phòng ban','Ngày cấp phát','Ngày thu hồi','Trạng thái','Người thực hiện','Ghi chú'];
  const cells=item=>[item.sequence??'—',item.name,item.code||'—',item.type,item.quantity,item.holder,item.department||'—',
    [date(item.issued_on),item.issue_time].filter(Boolean).join(' '),
    date(item.returned_on),state(item),item.actor||'—',item.note||'—'];
  const url=item=>item.source==='device'?'/api/assets/'+encodeURIComponent(item.asset_id)+'/handover/'+item.id:
    item.source==='legacy'?'/api/stock/issues/'+item.id:item.source==='excel'?'/api/warehouse/history/imported/'+item.id:'/api/warehouse/issues/'+item.id;
  async function save(values){
    const { item,mode }=active;
    let method='PUT',path=url(item),body={...values,quantity:Number(values.quantity)};
    if(mode==='return'){
      method='POST';
      if(item.source==='device'){
        path='/api/assets/'+encodeURIComponent(item.asset_id)+'/handover';
        body={...values,operation:'return',condition:values.condition==='Tốt'?'Sẵn sàng cấp lại':values.condition==='Cần sửa'?'Đang sửa':'Hỏng'};
      }else{
        path=item.source==='legacy'?'/api/stock/return':'/api/warehouse/return';
        body={...body,issueId:item.id};
      }
    }else if(item.source==='device'){
      body={...values,stage:'outgoing',accessories:item.accessories||''};
    }
    await mutate(path,method,body);setActive(null);await load();
  }
  async function remove(item){
    if(!window.confirm('Hủy lượt cấp phát '+item.name+' cho '+item.holder+'?'))return;
    try{await mutate(url(item),'DELETE');await load();}catch(e){setError(e.message);}
  }
  if(summaryOnly){
    const buckets=new Map();
    for(const item of items.filter(row=>!row.voided)){
      const month=item.issued_on.slice(0,7);
      const key=JSON.stringify([item.department||'Chưa phân phòng',month]);
      const bucket=buckets.get(key)||[item.department||'Chưa phân phòng',month,0,0];
      bucket[2]+=item.quantity;bucket[3]+=item.returned;buckets.set(key,bucket);
    }
    return h('section',{className:'panel history'},h('div',{className:'panel-head'},h('h2',null,'Tổng hợp cấp phát theo phòng ban và tháng')),
      h(ErrorMessage,{error}),h(DataTable,{headings:['Phòng ban','Tháng cấp','Số đã cấp','Số đã thu hồi'],
        rows:[...buckets].map(([id,[dept,month,qty,returned]])=>({id,cells:[dept,month.split('-').reverse().join('/'),qty,returned]})),empty:'Chưa có lượt giao nhận.'}));
  }
  return h(React.Fragment,null,
    h(Header,{title:'Danh sách cấp phát vật tư IT',subtitle:'Theo dõi một dòng cho mỗi lượt giao nhận.',
      action:h('div',{className:'actions'},
        role!=='viewer'?h('a',{className:'button primary',href:'#kho-it'},'Thêm cấp phát'):null,
        legacyItems?h('button',{className:'button',onClick:()=>exportWorkbook([labels,...records.map(cells)],'danh-sach-cap-phat-it')},'Xuất Excel'):
          h('a',{className:'button',download:'',href:'/api/warehouse/history?'+new URLSearchParams({format:'xlsx',
            filters:JSON.stringify({department,holder,type,status,from,to,query})})},'Xuất Excel'),
        h('button',{className:'button',onClick:()=>window.print()},'In / Lưu PDF'))}),
    h(DepartmentIssueSummary,{items:legacyItems||data!==null?items:null,error}),h(SummaryStrip,{entries:summary}),
    h('div',{className:'panel panel-head history-filters'},
      field('history-query','Tìm nhanh',{type:'search',value:query,maxLength:200,placeholder:'Vật tư, mã, người nhận…',onChange:e=>setQuery(e.target.value)}),
      h(Filter,{label:'Phòng ban',value:department,onChange:setDepartment,options:departments,multiple:true}),
      h(Filter,{label:'Nhân viên',value:holder,onChange:setHolder,options:[...new Set(items.map(item=>item.holder))],multiple:true}),
      h(Filter,{label:'Loại',value:type,onChange:setType,options:[...new Set(items.map(item=>item.type))],multiple:true}),
      h(Filter,{label:'Trạng thái',value:status,onChange:setStatus,options:['Đã ghi lịch sử','Đang sử dụng','Đã trả một phần','Đã thu hồi','Đã hủy'],multiple:true}),
      field('from','Từ ngày',{type:'date',value:from,onChange:e=>setFrom(e.target.value)}),
      field('to','Đến ngày',{type:'date',value:to,onChange:e=>setTo(e.target.value)}),
      h('button',{className:'button',onClick:()=>{setQuery('');setFrom('');setTo('');setDepartment([]);setHolder([]);setType([]);setStatus([]);}},'Xóa bộ lọc')),
    active?h(DialogForm,{title:(active.mode==='return'?'Thu hồi ':'Sửa lượt cấp ')+active.item.name,onSave:save,onCancel:()=>setActive(null)},
      active.mode==='return'?h(React.Fragment,null,
        active.item.source!=='device'?field('quantity','Số lượng trả',{type:'number',min:1,max:active.item.quantity-active.item.returned,defaultValue:1,required:true}):null,
        active.item.source!=='legacy'?h(React.Fragment,null,
          field('date','Ngày thu hồi',{type:'date',min:active.item.issued_on,max:today,defaultValue:today,required:true}),
          h('label',{className:'field'},'Tình trạng khi trả',h('select',{name:'condition'},['Tốt','Hỏng','Cần sửa'].map(label=>h('option',{key:label},label))))):null):
        h(React.Fragment,null,active.item.source==='excel'?field('name','Tên vật tư',{maxLength:250,required:true,defaultValue:active.item.name}):null,
          field('holder','Người nhận',{required:true,list:'history-people',defaultValue:active.item.holder}),
          h('datalist',{id:'history-people'},people.map(name=>h('option',{key:name,value:name}))),
          field('department','Phòng ban',{defaultValue:active.item.department,maxLength:120}),
          active.item.source!=='device'?h(React.Fragment,null,
            field('quantity','Số lượng',{type:'number',min:Math.max(1,active.item.returned),required:true,defaultValue:active.item.quantity}),
            ):null,field('date','Ngày cấp',{type:'date',max:today,required:true,defaultValue:active.item.issued_on})),
      field('note','Ghi chú',{maxLength:active.item.source==='excel'?1000:500,defaultValue:active.mode==='edit'?active.item.note:''})):null,
    h('section',{className:'panel history printable-history'},!legacyItems&&data===null?h('div',{className:'skeleton',role:'status','aria-label':'Đang tải giao nhận'}):null,
      h(DataTable,{headings:[...labels,'Thao tác'],rows:records.map(item=>({id:item.key,cells:[...cells(item),
        item.voided||role==='viewer'?'—':h('div',{className:'row-actions'},
          item.source!=='excel'&&item.returned<item.quantity?h('button',{className:'text-button',onClick:()=>setActive({item,mode:'return'})},'Thu hồi'):null,
          h('button',{className:'text-button',onClick:()=>setActive({item,mode:'edit'})},'Sửa'),
          role==='admin'?h('button',{className:'text-button danger',onClick:()=>remove(item)},'Xóa'):null)]})),
        empty:'Chưa có lượt giao nhận phù hợp.'})));
}

function StockRoom({mutate,people,departments,initialQuery,today,auth,assets,catalog,warehouseV2}) {
  const role=auth.role;
  const [data,setData]=useState(null);
  const [mode,setMode]=useState('');
  const [kind,setKind]=useState('lot');
  const [selected,setSelected]=useState([]);
  const [department,setDepartment]=useState('');
  const [type,setType]=useState('');
  const [status,setStatus]=useState('');
  const [returning,setReturning]=useState(null);
  const [query,setQuery]=useState(initialQuery||'');
  const [needle,setNeedle]=useState(initialQuery||'');
  const [suggestions,setSuggestions]=useState([]);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  async function load(){try{setData(await requestJson('/api/stock'));}catch(e){setError(e.message);}}
  useEffect(()=>{load();},[]);
  useEffect(()=>{const timer=setTimeout(()=>setNeedle(query),250);return()=>clearTimeout(timer);},[query]);
  useEffect(()=>{
    let active=true;
    if(warehouseV2&&needle.trim()){
      requestJson('/api/warehouse/suggestions?q='+encodeURIComponent(needle.trim()))
        .then(result=>{if(active)setSuggestions(result.items);},()=>{if(active)setSuggestions([]);});
    }
    return()=>{active=false;};
  },[needle,warehouseV2]);
  async function save(values){
    const quantity=Number(values.quantity);
    if(mode==='add'||mode==='product'){
      if(returning?.legacy)await mutate('/api/stock/products/'+returning.legacy,'PUT',{...values,quantity});
      else if(!warehouseV2)await mutate('/api/stock','POST',{...values,quantity});
      else await mutate('/api/warehouse/items'+(returning?'/'+encodeURIComponent(returning.id):''),returning?'PUT':'POST',{...values,quantity,kind});
    }else if(mode==='bulk'){
      await mutate('/api/warehouse/bulk','POST',{...values,quantity,ids:selected,action:'assign'});
    }else if(returning.legacy){
      await mutate('/api/stock/issue','POST',{...values,quantity,productId:returning.legacy});
    }else if(returning.stockLot){
      await mutate('/api/warehouse/issue','POST',{...values,quantity,assetId:returning.id});
    }else{
      await mutate('/api/assets/'+encodeURIComponent(returning.id)+'/handover','POST',{...values,operation:'assign',condition:'Hoạt động tốt'});
    }
    setMode('');setSelected([]);setNotice('Đã cập nhật tồn kho.');await load();
  }
  async function remove(item){
    if(!window.confirm(item?'Lưu trữ '+item.name+'?':'Lưu trữ '+selected.length+' dòng đã chọn?'))return;
    try{
      if(!item) await mutate('/api/warehouse/bulk','POST',{ids:selected,action:'archive'});
      else await mutate(item.legacy?'/api/stock/products/'+item.legacy:'/api/assets/'+encodeURIComponent(item.id),'DELETE');
      setSelected([]);setNotice('Đã lưu trữ.');await load();
    }catch(e){setError(e.message);}
  }
  const edit=(item,mode)=>{
    if(!warehouseV2&&mode==='product'&&!item.legacy){location.hash='#sua/'+item.id;return;}
    setReturning(item);setKind(!item||item.stockLot?'lot':'device');setDepartment('');setMode(mode);
  };
  const devices = assets.filter(asset => !asset.archived && isDevice(asset.type) && !canReturnDevice(asset) &&
    (asset.stockLot || ['Sẵn sàng cấp lại','Hỏng','Đang sửa'].includes(asset.status)));
  const all=[...devices,...(data?.products||[]).map(row=>({...row,id:'cu-'+row.id,legacy:row.id,stockLot:true,type:'Vật tư kho cũ',status:'Sẵn sàng cấp lại'}))];
  const types=[...new Set(all.map(row=>row.type))];
  const matched=all.filter(row=>(!type||row.type===type)&&(!status||row.status===status||row.statusLabel===status)&&
    fold([row.name,row.id,row.serial,row.type,row.department,row.note].filter(Boolean).join(' ')).includes(fold(needle.trim())));
  const count=row=>row.stockLot?Number(row.quantity)||0:inventoryQuantity(row);
  const totalsByLabel=new Map();
  for(const row of all.filter(item=>item.status==='Sẵn sàng cấp lại')){
    const genericLot=row.stockLot&&(row.type==='Khác'||row.legacy);
    const label=genericLot?row.name:row.type;
    const previous=totalsByLabel.get(label);
    totalsByLabel.set(label,[label,(previous?.[1]||0)+count(row),()=>{
      setType(!genericLot&&type!==label?label:'');
      setQuery(genericLot&&query!==label?label:'');
    }]);
  }
  const totals=[...totalsByLabel.values()].sort((a,b)=>b[1]-a[1]);
  return h(React.Fragment,null,h(Header,{title:'Kho IT',subtitle:'Thiết bị theo mã và vật tư theo số lượng trong một danh sách.',
    action:role!=='viewer'?h('button',{className:'button primary',onClick:()=>edit(null,'add')},'Thêm / nhập kho'):null}),
    h(SummaryStrip,{entries:totals}),
    h(ErrorMessage,{error}),notice?h('p',{role:'status'},notice):null,
    warehouseV2&&role!=='viewer'?h(WarehouseImport,{auth,mutate,onComplete:load,catalog}):null,
    mode&&role!=='viewer'?h(DialogForm,{key:mode+':'+(returning?.id||''),title:({add:'Thêm / nhập kho',
      issue:'Cấp phát '+returning?.name,product:'Sửa '+returning?.name,bulk:'Cấp phát '+selected.length+' dòng'})[mode],
      onSave:save,onCancel:()=>setMode('')},
      ['add','product'].includes(mode)?h('div',{className:'form-grid'},
        field('name','Tên mặt hàng',{required:true,maxLength:160,defaultValue:returning?.name}),
        warehouseV2&&!returning?h('label',{className:'field'},'Cách theo dõi',h('select',{value:kind,onChange:e=>setKind(e.target.value)},
          h('option',{value:'lot'},'Theo số lượng'),h('option',{value:'device'},'Thiết bị có mã'))):null,
        !returning?.legacy?h('label',{className:'field'},'Loại',h('select',{name:'type',defaultValue:returning?.type||'Khác'},
          catalog.filter(entry=>isDevice(entry.name)).map(entry=>h('option',{key:entry.name},entry.name)))):null,
        kind==='device'?h(React.Fragment,null,!returning?field('id','Mã (trống để tự tạo)',{maxLength:64}):null,
          field('serial','Serial',{maxLength:200,defaultValue:returning?.serial}),
          h('label',{className:'field'},'Tình trạng',h('select',{name:'status',defaultValue:returning?.status||'Sẵn sàng cấp lại'},
            ['Sẵn sàng cấp lại','Hỏng','Đang sửa'].map(label=>h('option',{key:label},label))))):null,
        h(OptionField,{name:'department',label:'Phòng ban lưu kho',category:'department',defaultValue:returning?.department,enabled:warehouseV2,role,mutate}),
        !returning?.legacy?h(React.Fragment,null,field('received','Ngày nhập',{type:'date',max:today,defaultValue:returning?.received||today}),
          h(OptionField,{name:'unit',label:'Đơn vị tính',category:'unit',defaultValue:returning?.unit,enabled:warehouseV2,role,mutate}),
          warehouseV2?h(OptionField,{name:'statusLabel',label:'Nhãn tình trạng',category:'statusLabel',
            defaultValue:returning?.statusLabel,enabled:true,role,mutate}):null,
          field('purchase','Ngày mua',{type:'date',max:today,defaultValue:returning?.purchase}),
          field('months','Bảo hành (tháng)',{type:'number',min:1,max:600,defaultValue:returning?.months})):null,
        field('note','Ghi chú',{maxLength:500,defaultValue:returning?.note})) :
      h('div',{className:'form-grid'},
        field('holder','Người nhận',{required:true,list:'stock-people',maxLength:200,onChange:e=>{
          const name=people.find(value=>fold(value)===fold(e.target.value.trim()));if(name)setDepartment(departments[name]||'');
        }}),
        h('datalist',{id:'stock-people'},people.map(name=>h('option',{key:name,value:name}))),
        field('department','Phòng ban',{maxLength:120,value:department,onChange:e=>setDepartment(e.target.value)}),
        field('date','Ngày cấp phát',{type:'date',required:true,max:today,defaultValue:today}),
        field('note','Ghi chú',{maxLength:500})),
      field('quantity','Số lượng',{type:'number',key:kind,min:(mode==='product'||warehouseV2&&mode==='add')&&kind==='lot'?0:1,
        max:mode==='issue'?(returning.stockLot?count(returning):1):mode==='bulk'?
          Math.min(...devices.filter(row=>selected.includes(row.id)).map(row=>row.stockLot?count(row):1)):kind==='device'?1:99999,step:1,
        defaultValue:mode==='product'?count(returning):1,required:true})):null,
    h('section',{className:'panel history'},
      h('div',{className:'panel-head'},h('h2',null,'Thiết bị trong kho'),h('div',{className:'actions'},
        h('label',{className:'field warehouse-search'},'Tìm trong Kho IT',h('span',{className:'search-input'},h(Icon,{name:'search'}),
          h('input',{type:'search',list:'warehouse-suggestions',placeholder:'Tìm tên, mã, serial, loại...',value:query,onChange:e=>setQuery(e.target.value)})),
          h('datalist',{id:'warehouse-suggestions'},suggestions.map(row=>h('option',{key:row.id+row.name,value:row.name},row.type)))),
        h(Filter,{label:'Loại',value:type,onChange:setType,options:types}),
        h(Filter,{label:'Tình trạng',value:status,onChange:setStatus,options:[...new Set(all.flatMap(row=>[row.status,row.statusLabel]).filter(Boolean))]}),
        h('button',{className:'button',onClick:()=>{setQuery('');setType('');setStatus('');}},'Xóa bộ lọc'))),
      selected.length?h('div',{className:'panel-head'},h('strong',null,'Đã chọn '+selected.length+' dòng'),
        h('div',{className:'actions'},h('button',{className:'button primary',onClick:()=>edit(null,'bulk')},'Cấp phát đã chọn'),
          role==='admin'?h('button',{className:'button danger',onClick:()=>remove(null)},'Xóa đã chọn'):null,
          h('button',{className:'button',onClick:()=>setSelected([])},'Bỏ chọn'))):null,
      data===null?h('div',{className:'skeleton',role:'status','aria-label':'Đang tải Kho IT'}):null,
      h(DataTable,{headings:['Chọn','Thiết bị / vật tư','Loại','Mã / serial','Số lượng','Tình trạng','Phòng ban','Ghi chú','Thao tác'],
        rows:matched.map(row=>({id:row.id,cells:[
          warehouseV2&&role!=='viewer'&&!row.legacy?h('input',{type:'checkbox','aria-label':'Chọn '+row.name,checked:selected.includes(row.id),
            onChange:e=>setSelected(current=>e.target.checked?[...current,row.id]:current.filter(id=>id!==row.id))}):'—',
          row.stockLot?row.name:h(AssetLink,{asset:row}),row.type,row.legacy?'—':row.serial||row.id,row.unit?count(row)+' '+row.unit:count(row),
          h(Badge,{tone:statusClass(row.status)},row.statusLabel?row.status+' · '+row.statusLabel:row.status),row.department||'—',
          [row.note,row.damagedQuantity?'Hỏng: '+row.damagedQuantity:'',row.repairQuantity?'Cần sửa: '+row.repairQuantity:''].filter(Boolean).join(' · ')||'—',
          role==='viewer'?'—':h('div',{className:'row-actions'},
            row.status==='Sẵn sàng cấp lại'&&count(row)>0?h('button',{className:'text-button',onClick:()=>edit(row,'issue')},'Cấp phát'):null,
            h('button',{className:'text-button',onClick:()=>edit(row,'product')},'Sửa'),
            role==='admin'?h('button',{className:'text-button danger',onClick:()=>remove(row)},'Xóa'):null,
            role==='admin'&&warehouseV2&&!row.legacy?h('a',{className:'text-button danger',href:'#cai-dat?don='+encodeURIComponent(row.id)},'Xóa vĩnh viễn'):null)]})),
        empty:'Không có thiết bị phù hợp. Thử xóa bộ lọc hoặc thêm thiết bị vào kho.'})),
    warehouseV2?h('div',{className:'actions history'},h('a',{className:'button',href:'#giao-nhan?tab=vat-tu'},'Danh sách cấp phát vật tư IT')):
      h(WarehouseHistory,{legacyItems:data?.issues||[],onLegacyReload:load,today,mutate,people,role}));
}

function App() {
  const [route, setRoute] = useState(location.hash);
  const [mobileNav, setMobileNav] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [auth, setAuth] = useState(null);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [toast, setToast] = useState('');
  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(''), 3600);
    return () => window.clearTimeout(timer);
  }, [toast]);
  async function loadSession() {
    setError('');
    try { setAuth(await requestJson('/api/session')); }
    catch (failure) { setError(failure.message); }
  }
  async function readAssets() {
    try {
      setData(await requestJson('/api/assets'));
      setError('');
    } catch (failure) {
      if (failure.status === 401) {
        setData(null);
        setNotice('Phiên đăng nhập đã hết. Hãy đăng nhập lại.');
        await loadSession();
      } else setError(failure.message);
    }
  }
  async function perform(path, method, payload) {
    const upload = payload instanceof FormData;
    const headers = { 'X-CSRF-Token': auth.csrf };
    if (!upload && payload !== undefined) headers['Content-Type'] = 'application/json';
    return requestJson(path, { method, headers, body: upload ? payload : JSON.stringify(payload) });
  }
  async function mutate(path, method, payload) {
    try {
      const result = await perform(path, method, payload);
      await readAssets();
      if (method === 'PUT' || method === 'DELETE' || (method === 'POST' &&
        (['/api/assets', '/api/stock/products', '/api/stock/issues'].includes(path) || path.endsWith('/handover')))) {
        setToast(payload?.operation === 'return' && path.endsWith('/handover') ? 'Đã thu hồi thiết bị về Kho IT.' :
          method === 'DELETE' ? 'Đã xóa bản ghi.' : 'Đã lưu thay đổi.');
      }
      return result;
    } catch (failure) {
      if (failure.status === 401 || failure.status === 409) await readAssets();
      throw failure;
    }
  }
  async function downloadPdf(ids, layout, skipPrinted = false, maintenance = '') {
    const response = await fetch('/api/labels', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': auth.csrf },
      body: JSON.stringify({ ids, layout, skipPrinted, maintenance }) });
    if (!response.ok) {
      if (response.status === 401) await readAssets();
      const failure = await response.json().catch(() => ({}));
      throw new Error(failure.error || 'Không tạo được tập tin tem QR.');
    }
    storeFile(await response.blob(), 'tem-tai-san.pdf');
  }
  async function authenticate(path, payload) {
    const next = await perform(path, 'POST', payload);
    setNotice('');
    setAuth(next);
  }
  async function logout() {
    try {
      const next = await perform('/api/logout', 'POST');
      setData(null);
      setAuth(next);
      location.hash = '#tong-quan';
    } catch (failure) {
      if (failure.status === 401) await readAssets(); else setError(failure.message);
    }
  }
  useEffect(() => {
    function update() { setRoute(location.hash); setMobileNav(false); window.scrollTo(0, 0); }
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  useEffect(() => { if (location.protocol !== 'file:') loadSession(); }, []);
  useEffect(() => {
    if (!auth?.authenticated) return;
    readAssets();
    const timer = setInterval(readAssets, 60000);
    return () => clearInterval(timer);
  }, [auth?.authenticated]);
  if (location.protocol === 'file:') return h('main', { className: 'auth-layout' }, h('section', { className: 'panel auth-card' },
    h('h1', null, 'IT Support Demo'), h('p', null, 'Mở ứng dụng qua máy chủ cục bộ để đăng nhập và lưu dữ liệu.'),
    h('a', { className: 'button primary', href: 'http://127.0.0.1:8091/' }, 'Mở ứng dụng')));
  if (!auth) return h('main', { className: 'auth-layout' }, error ?
    h('section', { className: 'panel auth-card' }, h(ErrorMessage, { error }), h('button', { className: 'button', onClick: loadSession }, 'Thử lại')) :
    h('div', { className: 'panel skeleton auth-skeleton', role: 'status', 'aria-label': 'Đang tải phiên đăng nhập' }));
  if (!auth.authenticated) return h(React.Fragment, null,
    notice ? h('p', { className: 'auth-notice', role: 'status' }, notice) : null, h(Login, { key: auth.needsSetup, auth, submit: authenticate }));
  const [page, id] = route.split('?')[0].split('/');
  const params = new URLSearchParams(route.split('?')[1]);
  const inventory = ['#tai-san', '#them', '#sua', '#nhap', '#tim-kiem'].includes(page);
  let content;
  if (data) {
    const { assets, today } = data;
    const asset = assets.find(item => item.id === id);
    const catalog = data.types || [];
    const employeeNames = data.employeeNames || [];
    if (page === '#mat-khau' && auth.role === 'admin') content=h(Vault,{mutate});
    else if (page === '#kho-it') content=h(StockRoom,{key:route,mutate,people:employeeNames,departments:data.employeeDepartments||{},
      initialQuery:params.get('q'),today,auth,assets,catalog,warehouseV2:data.warehouseV2});
    else if (page === '#nhan-vien') content = h(Employees, { mutate, canEdit: auth.role !== 'viewer' });
    else if (page === '#in-tem' || page === '#tao-tem') content = h(Labels, { key:page,material:page==='#tao-tem',assets, catalog, locations: data.locations || [], downloadPdf });
    else if (page === '#nguoi-dung' && auth.role === 'admin') content = h(Accounts, { mutate, currentUser: auth.username, canDelete:data.warehouseV2 });
    else if (page === '#cai-dat' && auth.role === 'admin') content = h(Settings, { data, mutate, auth, cleanupId:params.get('don') });
    else if (page === '#bao-cao') content = h(React.Fragment,null,h(Reports,{catalog,locations:data.locations||[]}),
      data.warehouseV2?h(WarehouseHistory,{today,mutate,role:auth.role,people:employeeNames,summaryOnly:true}):null);
    else if (page === '#quan-ly-ip') content = h(Networks, { key: route, networkId: id, mutate });
    else if (page === '#kiem-ke') content = h(Stocktake, { key: route, roundId: id, assets, catalog, today, locations: data.locations || [], mutate });
    else if (page === '#nhat-ky' && auth.role === 'admin') content = h(Audit, { key: route, route });
    else if (page === '#quet-qr') content = h(QrLookup, { assets });
    else if (page === '#danh-muc-loai') content = h(TypeCatalog, { catalog, mutate,assets,role:auth.role,warehouseV2:data.warehouseV2 });
    else if (page === '#giao-nhan') content = h(React.Fragment,null,
      data.warehouseV2?h('nav',{className:'module-links', 'aria-label':'Cấp phát và thu hồi'},
        h('a',{href:'#giao-nhan','aria-current':params.get('tab')!=='vat-tu'?'page':undefined},'Giao nhận thiết bị'),
        h('a',{href:'#giao-nhan?tab=vat-tu','aria-current':params.get('tab')==='vat-tu'?'page':undefined},'Danh sách cấp phát vật tư IT')):null,
      data.warehouseV2&&params.get('tab')==='vat-tu'?h(WarehouseHistory,{today,mutate,role:auth.role,people:employeeNames}):
        h(Handovers,{assets:assets.filter(item=>!item.stockLot),today,mutate,people:employeeNames,role:auth.role,warehouseV2:data.warehouseV2}));
    else if (page === '#vong-doi') content = h(Lifecycle, { assets:assets.filter(item=>!item.stockLot),today,mutate,role:auth.role });
    else if (page === '#nhap') content = h(ImportExcel, { mutate, canUndo: auth.role === 'admin' });
    else if (page === '#them' || (page === '#sua' && asset)) content = auth.role==='viewer'?
      h(Header,{title:'Tài khoản chỉ xem',action:h('a',{className:'button',href:'#tai-san'},'Về danh mục')}):
      h(AssetForm,{key:route,asset,mutate,codeFormat:data.assetCodeFormat,locations:data.locations||[],catalog,
        suppliers:data.supplierNames||[],initialLegacy:params.get('ma-cu'),role:auth.role,warehouseV2:data.warehouseV2});
    else if (id && inventory) {
      const people = [...new Set([...employeeNames, ...assets.filter(item => isDevice(item.type)).flatMap(item =>
        [item.holder, ...item.events.map(entry => entry[1])]).filter(Boolean)])].sort();
      content = h(Detail, { key: route, asset, today, mutate, people, catalog, downloadPdf, role: auth.role, openTransfer: params.get('giao-nhan') === '1' });
    }
    else if (inventory) content = h(Inventory, { key: route, assets:assets.filter(item=>!item.stockLot), today, mutate,
      locations:data.locations||[],catalog,people:employeeNames,role:auth.role,warehouseV2:data.warehouseV2,
      downloadPdf, initialQuery: page === '#tim-kiem' ? params.get('q') || '' : params.size ? '' : undefined,
      initialStatus: params.get('trang-thai'), initialMissing: params.get('thieu') === '1',
      initialDepartment: params.get('phong-ban'), initialHolder:params.get('nguoi'),warrantyWindow: params.get('bao-hanh') === '30' });
    else content = h(Dashboard, { assets: assets.filter(item => !item.archived && !item.stockLot), today,
      stockProducts:[...(data.stockProducts||[]),...assets.filter(item=>!item.archived&&item.stockLot)], canEdit: auth.role !== 'viewer',
      remind: auth.role === 'admin' ? () => mutate('/api/settings/telegram/remind', 'POST') : null });
  }
  const allowedMenu = (data?.menu || defaultMenu).filter(item =>
    menuCatalog.some(([route,,admin]) => route === item.route && (!admin || auth.role === 'admin')));
  if (auth.role === 'admin' && !allowedMenu.some(item => item.route === '#cai-dat')) {
    allowedMenu.push({ route: '#cai-dat', label: 'Cài đặt hệ thống' });
  }
  const defaultOrder = navigationGroups.flat();
  const menu = data?.menu ? allowedMenu : [...allowedMenu].sort((a, b) =>
    (defaultOrder.includes(a.route) ? defaultOrder.indexOf(a.route) : defaultOrder.length) -
    (defaultOrder.includes(b.route) ? defaultOrder.indexOf(b.route) : defaultOrder.length));
  const navGroups = [];
  for (const item of menu) {
    const category = navigationGroups.findIndex(group => group.includes(item.route));
    const last = navGroups.at(-1);
    if (last?.category === category) last.items.push(item);
    else navGroups.push({ category, items: [item] });
  }
  return h('div', { className: 'layout' + (collapsed ? ' nav-collapsed' : '') },
    h(Topbar, { assets: (data?.assets||[]).filter(item=>!item.stockLot), auth,
      products:[...(data?.stockProducts||[]),...(data?.assets||[]).filter(item=>item.stockLot&&!item.archived)],
      people:data?.employeeNames||[],today: data?.today,
      inStock: page === '#kho-it', expandedNav: window.matchMedia('(max-width: 760px)').matches ? mobileNav : !collapsed,
      onToggle: () => window.matchMedia('(max-width: 760px)').matches ? setMobileNav(!mobileNav) : setCollapsed(!collapsed) }),
    h('aside', { className: 'sidebar' },
      h('nav', { id: 'primary-navigation', className: mobileNav ? 'mobile-open' : '', 'aria-label': 'Điều hướng chính' },
        navGroups.map(({ items: group }, index) => h('div', { className: 'nav-group', key: index },
          group.map(item => h('a', { key: item.route, href: item.route, title: item.label, 'aria-label': item.label,
            'aria-current': (page || '#tong-quan') === item.route || (item.route === '#tai-san' && inventory) ? 'page' : undefined },
            h(Icon, { name: navigationIcons[item.route] || 'asset' }), h('span', null, item.label)))))),
      h('footer', { className: 'nav-footer' },
        auth.role !== 'viewer' ? h('a', { className: 'button primary quick-add', href: '#them', 'aria-label': 'Thêm tài sản', title: 'Thêm tài sản' }, h(Icon, { name: 'plus' })) : null,
        h('div', { className: 'nav-account' }, h('strong', null, auth.displayName || auth.username), h('small', null, roleLabels[auth.role])),
        h('button', { className: 'chrome-icon signout', type: 'button', onClick: logout, title: 'Đăng xuất', 'aria-label': 'Đăng xuất' }, h(Icon, { name: 'exit' })))),
    h('main', null, error ? h('div', { className: 'actions' }, h(ErrorMessage, { error }),
      h('button', { className: 'button', onClick: readAssets }, 'Tải lại dữ liệu')) : null,
    (data?.sections||[]).filter(item=>item.page===(page||'#tong-quan')).map((item,index)=>h('section',{key:index,className:'panel form-panel history'},
      h('h2',null,item.title),h('p',null,item.text))),
    content || (!error ? h('div', { className: 'panel skeleton', role: 'status', 'aria-label': 'Đang tải danh mục' }) : null)),
    toast ? h('div', { className: 'app-toast', role: 'status' }, toast) : null
  );
}

ReactDOM.createRoot(document.getElementById('root')).render(h(App));
if (location.protocol !== 'file:' && navigator.serviceWorker) {
  navigator.serviceWorker.register('/worker.js').catch(() => {});
}

