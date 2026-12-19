using System;
using System.IO;
using System.Text;
using System.Runtime.InteropServices;

// Fixed commands only. The GUI parent never creates a console. The child starts
// suspended, inside a kill-on-close job, so scheduler cancellation cannot leave
// backup workers continuing behind the task's back.
internal static class MYLIBSilentTasks {
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
    struct StartupInfo {
        public int cb;
        public string reserved, desktop, title;
        public int x, y, xSize, ySize, xChars, yChars, fill, flags;
        public short show, reservedBytes;
        public IntPtr reservedPointer, input, output, error;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct ProcessInfo { public IntPtr process, thread; public uint pid, tid; }
    [StructLayout(LayoutKind.Sequential)]
    struct BasicLimits {
        public long processTime, jobTime;
        public uint flags;
        public UIntPtr minWorkingSet, maxWorkingSet;
        public uint activeProcesses;
        public UIntPtr affinity;
        public uint priority, scheduling;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct IoCounters { public ulong readOps, writeOps, otherOps, readBytes, writeBytes, otherBytes; }
    [StructLayout(LayoutKind.Sequential)]
    struct ExtendedLimits {
        public BasicLimits basic;
        public IoCounters io;
        public UIntPtr processMemory, jobMemory, peakProcessMemory, peakJobMemory;
    }
    [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
    static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool SetInformationJobObject(IntPtr job, int kind, ref ExtendedLimits data, uint length);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode, EntryPoint="CreateProcessW")]
    static extern bool CreateProcess(string app, StringBuilder command, IntPtr processAttributes,
        IntPtr threadAttributes, bool inherit, uint flags, IntPtr environment, string directory,
        ref StartupInfo startup, out ProcessInfo process);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool GetExitCodeProcess(IntPtr handle, out uint code);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool TerminateProcess(IntPtr process, uint code);
    [DllImport("kernel32.dll")]
    static extern bool CloseHandle(IntPtr handle);

    public static int Main(string[] args) {
        IntPtr job=IntPtr.Zero;
        ProcessInfo child=new ProcessInfo();
        bool assigned=false;
        try {
            if (args.Length!=1) return 1;
            string auto=Directory.GetParent(AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar)).FullName;
            string root=Directory.GetParent(Directory.GetParent(auto).FullName).FullName;
            string script;
            bool probe=false;
            switch (args[0]) {
                case "backup-probe": probe=true; goto case "backup";
                case "backup": script=Path.Combine(root,"Run-MYLIBBackup.ps1"); break;
                case "cloud-probe": probe=true; goto case "cloud";
                case "cloud": script=Path.Combine(auto,"Run-MYLIBCloudVerification.ps1"); break;
                case "retention": script=Path.Combine(auto,@"automatic-retention-v2\Run-MYLIBAutomaticRetention.ps1"); break;
                default: return 1;
            }
            string ps=Path.Combine(Environment.SystemDirectory,@"WindowsPowerShell\v1.0\powershell.exe");
            if (!File.Exists(ps) || !File.Exists(script)) return 1;
            var cmd=new StringBuilder("\""+ps+"\" -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File \""+script+"\""+(probe?" -CoordinationProbe":""));
            job=CreateJobObject(IntPtr.Zero,null);
            if(job==IntPtr.Zero) return 1;
            var limits=new ExtendedLimits();
            limits.basic.flags=0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            if(!SetInformationJobObject(job,9,ref limits,(uint)Marshal.SizeOf(typeof(ExtendedLimits)))) return 1;
            var startup=new StartupInfo();
            startup.cb=Marshal.SizeOf(typeof(StartupInfo));
            startup.flags=1; // STARTF_USESHOWWINDOW
            startup.show=0;  // SW_HIDE
            if(!CreateProcess(ps,cmd,IntPtr.Zero,IntPtr.Zero,false,0x08000004,IntPtr.Zero,
                Path.GetDirectoryName(script),ref startup,out child)) return 1;
            if(!AssignProcessToJobObject(job,child.process)) return 1;
            assigned=true;
            if(ResumeThread(child.thread)==0xffffffff) return 1;
            if(WaitForSingleObject(child.process,0xffffffff)!=0) return 1;
            uint code;
            return GetExitCodeProcess(child.process,out code)?unchecked((int)code):1;
        } catch { return 1; }
        finally {
            if(child.process!=IntPtr.Zero && !assigned) TerminateProcess(child.process,1);
            if(job!=IntPtr.Zero) CloseHandle(job);
            if(child.thread!=IntPtr.Zero) CloseHandle(child.thread);
            if(child.process!=IntPtr.Zero) CloseHandle(child.process);
        }
    }
}
