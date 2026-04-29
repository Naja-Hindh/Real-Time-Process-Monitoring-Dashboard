// State
let ws;
let isConnected = false;
let isPaused = false;
let reconnectAttempts = 0;
const MAX_DATA_POINTS = 50;

let processesData = [];
let currentSort = { column: 'cpu', ascending: false };
let searchQuery = '';

// DOM Elements
const elements = {
    cpuText: document.getElementById('cpu-text'),
    cpuBar: document.getElementById('cpu-bar'),
    memText: document.getElementById('mem-text'),
    memBar: document.getElementById('mem-bar'),
    procCountText: document.getElementById('proc-count-text'),
    lastUpdated: document.getElementById('last-updated'),
    connIndicator: document.getElementById('conn-indicator'),
    connText: document.getElementById('conn-text'),
    initialLoader: document.getElementById('initial-loader'),
    tableBody: document.getElementById('process-table-body'),
    emptyState: document.getElementById('table-empty-state'),
    searchInput: document.getElementById('search-input'),
    topProcsContainer: document.getElementById('top-procs-container'),
    toggleUpdates: document.getElementById('toggle-updates'),
    toggleKnob: document.getElementById('toggle-knob'),
    // Modals
    killModal: document.getElementById('kill-modal'),
    killModalContent: document.getElementById('kill-modal-content'),
    killProcName: document.getElementById('kill-proc-name'),
    killProcPid: document.getElementById('kill-proc-pid'),
    cancelKillBtn: document.getElementById('cancel-kill-btn'),
    confirmKillBtn: document.getElementById('confirm-kill-btn'),
    killBtnText: document.getElementById('kill-btn-text'),
    killBtnSpinner: document.getElementById('kill-btn-spinner'),
    
    detailsModal: document.getElementById('details-modal'),
    detailsModalContent: document.getElementById('details-modal-content'),
    detailsContent: document.getElementById('details-content'),
    closeDetailsBtn: document.getElementById('close-details-btn'),
};

// Charts
const chartOptions = {
    responsive: true,
    maintainAspectRatio: false,
    animation: false, // Disable heavy animations for performance
    plugins: {
        legend: { display: false }
    },
    scales: {
        x: { display: false },
        y: { min: 0, max: 100, grid: { color: '#334155' }, ticks: { color: '#94a3b8' } }
    },
    elements: {
        point: { radius: 0 },
        line: { tension: 0.4, borderWidth: 2 }
    }
};

const cpuCtx = document.getElementById('cpuChart').getContext('2d');
const cpuChart = new Chart(cpuCtx, {
    type: 'line',
    data: {
        labels: Array(MAX_DATA_POINTS).fill(''),
        datasets: [{
            data: Array(MAX_DATA_POINTS).fill(0),
            borderColor: '#8b5cf6', // violet
            backgroundColor: 'rgba(139, 92, 246, 0.1)',
            fill: true
        }]
    },
    options: chartOptions
});

const memCtx = document.getElementById('memChart').getContext('2d');
const memChart = new Chart(memCtx, {
    type: 'line',
    data: {
        labels: Array(MAX_DATA_POINTS).fill(''),
        datasets: [{
            data: Array(MAX_DATA_POINTS).fill(0),
            borderColor: '#3b82f6', // blue
            backgroundColor: 'rgba(59, 130, 246, 0.1)',
            fill: true
        }]
    },
    options: chartOptions
});

// Initialization
function init() {
    setupEventListeners();
    connectWebSocket();
}

function connectWebSocket() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws`;
    
    ws = new WebSocket(wsUrl);

    ws.onopen = () => {
        isConnected = true;
        reconnectAttempts = 0;
        updateConnectionStatus('Connected', 'bg-green-500', 'text-green-500', false);
        
        // Hide loader
        if (elements.initialLoader) {
            elements.initialLoader.style.opacity = '0';
            setTimeout(() => {
                elements.initialLoader.style.display = 'none';
            }, 500);
        }
        
        showToast('Connected to monitoring server', 'success');
    };

    ws.onmessage = (event) => {
        if (isPaused) return;
        
        try {
            const msg = JSON.parse(event.data);
            if (msg.type === 'system') {
                updateSystemMetrics(msg.data);
            } else if (msg.type === 'processes') {
                processesData = msg.data;
                renderProcessTable();
                updateTopProcesses();
            }
        } catch (e) {
            console.error('Error parsing message', e);
        }
    };

    ws.onclose = () => {
        isConnected = false;
        updateConnectionStatus('Disconnected', 'bg-red-500', 'text-red-500', false);
        scheduleReconnect();
    };

    ws.onerror = (err) => {
        console.error('WebSocket error:', err);
        ws.close();
    };
}

function scheduleReconnect() {
    let delay = Math.min(1000 * Math.pow(2, reconnectAttempts), 10000); // Max 10s
    reconnectAttempts++;
    updateConnectionStatus(`Reconnecting in ${delay/1000}s...`, 'bg-yellow-500', 'text-yellow-500', true);
    
    setTimeout(() => {
        updateConnectionStatus('Connecting...', 'bg-yellow-500', 'text-yellow-500', true);
        connectWebSocket();
    }, delay);
}

function updateConnectionStatus(text, bgClass, textClass, pulse) {
    elements.connText.textContent = text;
    elements.connText.className = `font-medium ${textClass}`;
    elements.connIndicator.className = `w-2.5 h-2.5 rounded-full ${bgClass} ${pulse ? 'animate-pulse' : ''}`;
}

// Data Handling & Rendering
function updateSystemMetrics(data) {
    if (data.error) {
        console.error("Metrics error:", data.error);
        return;
    }

    const cpu = data.cpu_percent.toFixed(1);
    const mem = data.memory_percent.toFixed(1);
    const count = data.total_processes;

    // Update Text and Bars
    elements.cpuText.textContent = `${cpu}%`;
    elements.cpuBar.style.width = `${cpu}%`;
    elements.memText.textContent = `${mem}%`;
    elements.memBar.style.width = `${mem}%`;
    elements.procCountText.textContent = count;

    // Update Timestamp
    const now = new Date();
    elements.lastUpdated.textContent = now.toLocaleTimeString();

    // Update Charts
    updateChart(cpuChart, cpu);
    updateChart(memChart, mem);

    // Alerts
    if (cpu > 80) showToast('High CPU Usage Warning!', 'warning');
    if (mem > 80) showToast('High Memory Usage Warning!', 'warning');
}

function updateChart(chart, value) {
    const dataArray = chart.data.datasets[0].data;
    dataArray.shift(); // Remove first element
    dataArray.push(parseFloat(value)); // Add new element
    chart.update(); // Update without animation
}

function updateTopProcesses() {
    if (!processesData || processesData.length === 0) return;
    
    // Create a copy and sort purely by CPU
    const sorted = [...processesData].sort((a, b) => b.cpu_percent - a.cpu_percent).slice(0, 5);
    
    elements.topProcsContainer.innerHTML = '';
    sorted.forEach(p => {
        const div = document.createElement('div');
        div.className = 'flex justify-between items-center py-2 px-3 hover:bg-slate-800/50 rounded-lg transition-colors cursor-pointer';
        div.onclick = () => showProcessDetails(p.pid);
        
        div.innerHTML = `
            <div class="flex flex-col overflow-hidden">
                <span class="text-white text-sm font-medium truncate w-32">${p.name}</span>
                <span class="text-slate-500 text-xs font-mono">PID: ${p.pid}</span>
            </div>
            <div class="flex flex-col items-end">
                <span class="text-${p.cpu_percent > 50 ? 'red' : (p.cpu_percent > 20 ? 'orange' : 'indigo')}-400 font-bold text-sm">${p.cpu_percent.toFixed(1)}%</span>
            </div>
        `;
        elements.topProcsContainer.appendChild(div);
    });
}

function renderProcessTable() {
    let filtered = processesData.filter(p => {
        const q = searchQuery.toLowerCase();
        return p.name.toLowerCase().includes(q) || p.pid.toString().includes(q);
    });

    filtered.sort((a, b) => {
        let valA = a[currentSort.column];
        let valB = b[currentSort.column];
        
        if (typeof valA === 'string') valA = valA.toLowerCase();
        if (typeof valB === 'string') valB = valB.toLowerCase();
        
        if (valA < valB) return currentSort.ascending ? -1 : 1;
        if (valA > valB) return currentSort.ascending ? 1 : -1;
        return 0;
    });

    // Efficient DOM Update: Only re-render if count or order changes significantly, 
    // or just re-render cleanly using fragment (since there are only ~100-300 rows usually)
    const fragment = document.createDocumentFragment();
    
    if (filtered.length === 0) {
        elements.tableBody.innerHTML = '';
        elements.emptyState.classList.remove('hidden');
        elements.emptyState.classList.add('flex');
    } else {
        elements.emptyState.classList.add('hidden');
        elements.emptyState.classList.remove('flex');
        
        filtered.forEach(p => {
            const tr = document.createElement('tr');
            tr.className = 'border-b border-dark-border cursor-pointer';
            if (p.cpu_percent > 80 || p.memory_percent > 80) tr.classList.add('high-usage-row');
            else if (p.cpu_percent > 50 || p.memory_percent > 50) tr.classList.add('warning-usage-row');

            // Click row to show details (except when clicking buttons)
            tr.onclick = (e) => {
                if (!e.target.closest('button')) showProcessDetails(p.pid);
            };

            tr.innerHTML = `
                <td class="px-6 py-3 font-mono text-indigo-400">${p.pid}</td>
                <td class="px-6 py-3 text-white font-medium truncate max-w-[150px]">${p.name}</td>
                <td class="px-6 py-3 text-right ${p.cpu_percent > 50 ? 'text-red-400' : ''}">${p.cpu_percent.toFixed(1)}%</td>
                <td class="px-6 py-3 text-right ${p.memory_percent > 50 ? 'text-orange-400' : ''}">${p.memory_percent.toFixed(1)}%</td>
                <td class="px-6 py-3 text-center">
                    <span class="px-2 py-1 text-xs rounded-full ${p.status === 'running' ? 'bg-green-500/10 text-green-500' : 'bg-slate-700 text-slate-300'}">${p.status}</span>
                </td>
                <td class="px-6 py-3 text-right">
                    <button class="px-3 py-1 bg-red-500/10 hover:bg-red-500 hover:text-white text-red-500 rounded transition-colors text-xs border border-red-500/20 kill-btn" data-pid="${p.pid}" data-name="${p.name}">Kill</button>
                </td>
            `;
            fragment.appendChild(tr);
        });

        elements.tableBody.innerHTML = '';
        elements.tableBody.appendChild(fragment);

        // Attach event listeners to new kill buttons
        document.querySelectorAll('.kill-btn').forEach(btn => {
            btn.onclick = (e) => {
                e.stopPropagation();
                openKillModal(btn.dataset.pid, btn.dataset.name);
            };
        });
    }
}

// Event Listeners
function setupEventListeners() {
    // Search
    elements.searchInput.addEventListener('input', (e) => {
        searchQuery = e.target.value;
        renderProcessTable();
    });

    // Sort
    document.querySelectorAll('th[data-sort]').forEach(th => {
        th.addEventListener('click', () => {
            const col = th.dataset.sort;
            if (currentSort.column === col) {
                currentSort.ascending = !currentSort.ascending;
            } else {
                currentSort.column = col;
                currentSort.ascending = true;
            }
            
            // Update UI Icons
            document.querySelectorAll('th .sort-icon').forEach(icon => {
                icon.classList.add('opacity-0');
            });
            const icon = th.querySelector('.sort-icon');
            icon.classList.remove('opacity-0');
            icon.textContent = currentSort.ascending ? '↑' : '↓';
            
            renderProcessTable();
        });
    });

    // Toggle Updates
    elements.toggleUpdates.addEventListener('click', () => {
        isPaused = !isPaused;
        if (isPaused) {
            elements.toggleUpdates.classList.replace('bg-indigo-500', 'bg-slate-600');
            elements.toggleKnob.classList.remove('translate-x-6');
            elements.toggleKnob.classList.add('translate-x-1');
            showToast('Live updates paused', 'info');
        } else {
            elements.toggleUpdates.classList.replace('bg-slate-600', 'bg-indigo-500');
            elements.toggleKnob.classList.add('translate-x-6');
            elements.toggleKnob.classList.remove('translate-x-1');
            showToast('Live updates resumed', 'success');
        }
    });

    // Modals
    elements.cancelKillBtn.addEventListener('click', closeKillModal);
    elements.closeDetailsBtn.addEventListener('click', closeDetailsModal);
    
    // Close modals on outside click
    [elements.killModal, elements.detailsModal].forEach(modal => {
        modal.addEventListener('click', (e) => {
            if (e.target === modal) {
                closeKillModal();
                closeDetailsModal();
            }
        });
    });
}

// Modal Logic
let currentKillPid = null;

function openKillModal(pid, name) {
    currentKillPid = pid;
    elements.killProcName.textContent = name;
    elements.killProcPid.textContent = pid;
    
    elements.killModal.classList.remove('hidden');
    elements.killModal.classList.add('flex');
    
    // Small delay to allow display block before transition
    requestAnimationFrame(() => {
        elements.killModalContent.classList.remove('scale-95', 'opacity-0');
        elements.killModalContent.classList.add('scale-100', 'opacity-100');
    });

    // Reset button state
    elements.killBtnText.textContent = 'Terminate';
    elements.killBtnSpinner.classList.add('hidden');
    elements.confirmKillBtn.disabled = false;
    
    // Remove old listeners to avoid multiple triggers
    const newBtn = elements.confirmKillBtn.cloneNode(true);
    elements.confirmKillBtn.parentNode.replaceChild(newBtn, elements.confirmKillBtn);
    elements.confirmKillBtn = newBtn;
    
    elements.confirmKillBtn.addEventListener('click', executeKill);
}

function closeKillModal() {
    elements.killModalContent.classList.remove('scale-100', 'opacity-100');
    elements.killModalContent.classList.add('scale-95', 'opacity-0');
    
    setTimeout(() => {
        elements.killModal.classList.add('hidden');
        elements.killModal.classList.remove('flex');
        currentKillPid = null;
    }, 200);
}

async function executeKill() {
    if (!currentKillPid) return;

    elements.killBtnText.textContent = 'Terminating...';
    elements.killBtnSpinner.classList.remove('hidden');
    elements.confirmKillBtn.disabled = true;

    try {
        const response = await fetch(`/api/kill/${currentKillPid}`, {
            method: 'POST'
        });
        const result = await response.json();

        if (response.ok && result.success) {
            showToast(result.message, 'success');
            // Remove locally so it feels fast
            processesData = processesData.filter(p => p.pid !== parseInt(currentKillPid));
            renderProcessTable();
        } else {
            showToast(result.error || 'Failed to terminate process', 'error');
        }
    } catch (err) {
        showToast('Network error while terminating process', 'error');
    } finally {
        closeKillModal();
    }
}

function showProcessDetails(pid) {
    const process = processesData.find(p => p.pid === parseInt(pid));
    if (!process) return;

    elements.detailsContent.innerHTML = `
        <div class="grid grid-cols-2 gap-4">
            <div class="bg-slate-800/50 p-3 rounded-lg border border-dark-border">
                <span class="block text-slate-500 text-xs mb-1">Process Name</span>
                <span class="text-white font-medium">${process.name}</span>
            </div>
            <div class="bg-slate-800/50 p-3 rounded-lg border border-dark-border">
                <span class="block text-slate-500 text-xs mb-1">PID</span>
                <span class="text-indigo-400 font-mono">${process.pid}</span>
            </div>
            <div class="bg-slate-800/50 p-3 rounded-lg border border-dark-border">
                <span class="block text-slate-500 text-xs mb-1">CPU Usage</span>
                <span class="text-${process.cpu_percent > 50 ? 'red' : 'white'} font-medium">${process.cpu_percent.toFixed(2)}%</span>
            </div>
            <div class="bg-slate-800/50 p-3 rounded-lg border border-dark-border">
                <span class="block text-slate-500 text-xs mb-1">Memory Usage</span>
                <span class="text-${process.memory_percent > 50 ? 'orange' : 'white'} font-medium">${process.memory_percent.toFixed(2)}%</span>
            </div>
            <div class="bg-slate-800/50 p-3 rounded-lg border border-dark-border">
                <span class="block text-slate-500 text-xs mb-1">Status</span>
                <span class="capitalize text-white">${process.status}</span>
            </div>
            <div class="bg-slate-800/50 p-3 rounded-lg border border-dark-border">
                <span class="block text-slate-500 text-xs mb-1">Threads</span>
                <span class="text-white">${process.threads || 'N/A'}</span>
            </div>
        </div>
    `;

    elements.detailsModal.classList.remove('hidden');
    elements.detailsModal.classList.add('flex');
    
    requestAnimationFrame(() => {
        elements.detailsModalContent.classList.remove('scale-95', 'opacity-0');
        elements.detailsModalContent.classList.add('scale-100', 'opacity-100');
    });
}

function closeDetailsModal() {
    elements.detailsModalContent.classList.remove('scale-100', 'opacity-100');
    elements.detailsModalContent.classList.add('scale-95', 'opacity-0');
    
    setTimeout(() => {
        elements.detailsModal.classList.add('hidden');
        elements.detailsModal.classList.remove('flex');
    }, 200);
}

// Toasts
function showToast(message, type = 'info') {
    const container = document.getElementById('toast-container');
    const toast = document.createElement('div');
    
    let bg = 'bg-slate-800 border-slate-700';
    let icon = '';
    
    if (type === 'success') {
        bg = 'bg-green-900/80 border-green-700';
        icon = '<svg class="w-5 h-5 text-green-400 mr-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"></path></svg>';
    } else if (type === 'error') {
        bg = 'bg-red-900/80 border-red-700';
        icon = '<svg class="w-5 h-5 text-red-400 mr-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>';
    } else if (type === 'warning') {
        bg = 'bg-orange-900/80 border-orange-700';
        icon = '<svg class="w-5 h-5 text-orange-400 mr-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"></path></svg>';
    } else {
        icon = '<svg class="w-5 h-5 text-indigo-400 mr-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg>';
    }

    toast.className = `flex items-center p-4 mb-4 text-white rounded-lg border shadow-lg backdrop-blur-sm pointer-events-auto toast-enter ${bg}`;
    toast.innerHTML = `${icon} <div class="text-sm font-medium">${message}</div>`;
    
    container.appendChild(toast);
    
    setTimeout(() => {
        toast.classList.replace('toast-enter', 'toast-exit');
        setTimeout(() => toast.remove(), 300);
    }, 4000);
}

// Start
document.addEventListener('DOMContentLoaded', init);
