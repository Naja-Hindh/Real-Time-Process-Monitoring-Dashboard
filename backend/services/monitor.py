import psutil
import os
import time

def get_system_metrics():
    """
    Get system metrics including CPU, Memory and total process count.
    Uses interval=0.1 for CPU percent to get a quick but accurate snapshot, 
    since this might be called in an async loop.
    For the most accurate reading, the caller could use interval=1, but that blocks for 1s.
    """
    try:
        # User requested interval-based measurement for accuracy
        cpu = psutil.cpu_percent(interval=0.5) 
        memory = psutil.virtual_memory()
        
        return {
            "cpu_percent": cpu,
            "memory_percent": memory.percent,
            "total_processes": len(psutil.pids())
        }
    except Exception as e:
        return {"error": str(e)}

def get_process_list():
    """
    Get a list of all running processes with their details.
    """
    processes = []
    # Fetch all processes at once to optimize performance
    for p in psutil.process_iter(['pid', 'name', 'cpu_percent', 'memory_percent', 'status', 'num_threads']):
        try:
            info = p.info
            processes.append({
                "pid": info['pid'],
                "name": info['name'],
                "cpu_percent": info['cpu_percent'] or 0.0,
                "memory_percent": round(info['memory_percent'] or 0.0, 2),
                "status": info['status'],
                "threads": info['num_threads']
            })
        except (psutil.NoSuchProcess, psutil.AccessDenied, psutil.ZombieProcess):
            pass
            
    # Sort processes by CPU usage descending by default
    processes.sort(key=lambda x: x['cpu_percent'], reverse=True)
    return processes

def get_top_processes(n=5):
    """
    Get top N processes by CPU usage.
    """
    procs = get_process_list()
    return procs[:n]

def kill_process(pid: int):
    """
    Kill a process by PID with strict Safe Mode checks.
    """
    current_pid = os.getpid()
    
    # 1. Prevent killing PID < 100
    if pid < 100:
        return {"success": False, "error": "Cannot kill critical system processes (PID < 100)."}
        
    # 2. Prevent killing the current app
    if pid == current_pid:
        return {"success": False, "error": "Cannot kill the monitoring dashboard itself."}
        
    try:
        p = psutil.Process(pid)
        
        # 3. Prevent killing parent processes (basic check, could be expanded to full tree)
        if p.ppid() == current_pid or current_pid in [parent.pid for parent in p.parents()]:
             return {"success": False, "error": "Cannot kill parent or ancestor processes."}
             
        # 4. Check user ownership (only kill processes owned by the current user)
        # Note: Depending on OS, getting username might fail or be different.
        try:
            current_user = psutil.Process(current_pid).username()
            target_user = p.username()
            if current_user != target_user:
                return {"success": False, "error": f"Access Denied: You can only kill your own processes. Process owned by {target_user}."}
        except Exception:
            # If we can't determine users, fail closed (safe)
            return {"success": False, "error": "Could not verify process ownership."}
            
        # All checks passed, attempt termination
        p.terminate()
        p.wait(timeout=3) # Wait for it to terminate
        
        return {"success": True, "message": f"Process {pid} terminated successfully."}
        
    except psutil.NoSuchProcess:
        return {"success": False, "error": f"Process {pid} does not exist or was already terminated."}
    except psutil.AccessDenied:
        return {"success": False, "error": f"Access Denied: Insufficient permissions to kill process {pid}."}
    except Exception as e:
        return {"success": False, "error": str(e)}
