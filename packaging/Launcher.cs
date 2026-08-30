using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("作业统计工具")]
[assembly: AssemblyDescription("多班级学生作业完成情况统计工具（本地离线）")]
[assembly: AssemblyProduct("作业统计工具")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]

namespace HomeworkTracker
{
    internal static class Program
    {
        internal const string AppName = "作业统计工具";
        private const string Prefix = "site/";
        private const int FirstPort = 17321;
        private const int PortTries = 40;
        private const string HealthPath = "/api/launcher";
        private const string WebdavPath = "/api/webdav";
        private const int MaxBodyBytes = 64 * 1024 * 1024;

        private static readonly byte[] EmptyBody = new byte[0];

        private static readonly Dictionary<string, byte[]> Files =
            new Dictionary<string, byte[]>(StringComparer.OrdinalIgnoreCase);

        private static TcpListener _listener;
        private static volatile bool _running = true;
        internal static string Url = "";

        [STAThread]
        private static void Main()
        {
            bool first;
            using (new Mutex(true, "Local\\HomeworkTrackerSingleInstance", out first))
            {
                if (!first)
                {
                    MessageBox.Show("程序已经在运行了，请查看屏幕右下角的托盘图标。",
                        AppName, MessageBoxButtons.OK, MessageBoxIcon.Information);
                    return;
                }
                Run();
            }
        }

        private static void Run()
        {
            Application.EnableVisualStyles();
            EnableModernTls();
            try
            {
                LoadEmbeddedSite();
            }
            catch (Exception ex)
            {
                Fatal("程序内置的页面文件读取失败。\r\n\r\n" + ex.Message);
                return;
            }

            int port = StartListener();
            if (port < 0)
            {
                Fatal("无法在本机启动服务，端口 " + FirstPort + " 起的 " + PortTries +
                      " 个端口都被占用了。\r\n\r\n请关闭占用端口的程序后重试。");
                return;
            }

            Url = "http://127.0.0.1:" + port + "/";

            Thread accept = new Thread(AcceptLoop);
            accept.IsBackground = true;
            accept.Start();

            OpenBrowser();
            TrayUi.Show();
            Application.Run();

            _running = false;
            try { _listener.Stop(); } catch { }
        }

        private static void EnableModernTls()
        {
            try
            {
                ServicePointManager.DefaultConnectionLimit = 16;
                ServicePointManager.Expect100Continue = false;
                ServicePointManager.SecurityProtocol =
                    (SecurityProtocolType)(0xC0 | 0x300 | 0xC00);
            }
            catch { }
        }

        private static void LoadEmbeddedSite()
        {
            Assembly asm = Assembly.GetExecutingAssembly();
            foreach (string name in asm.GetManifestResourceNames())
            {
                if (!name.StartsWith(Prefix, StringComparison.OrdinalIgnoreCase)) continue;
                using (Stream s = asm.GetManifestResourceStream(name))
                using (MemoryStream ms = new MemoryStream())
                {
                    s.CopyTo(ms);
                    Files["/" + name.Substring(Prefix.Length).Replace('\\', '/')] = ms.ToArray();
                }
            }
            if (!Files.ContainsKey("/index.html"))
                throw new Exception("缺少 index.html，打包过程可能不完整。");
        }

        private static int StartListener()
        {
            for (int i = 0; i < PortTries; i++)
            {
                int port = FirstPort + i;
                try
                {
                    TcpListener l = new TcpListener(IPAddress.Loopback, port);
                    l.Start();
                    _listener = l;
                    return port;
                }
                catch (SocketException) { }
            }
            return -1;
        }

        private static void AcceptLoop()
        {
            while (_running)
            {
                TcpClient client;
                try { client = _listener.AcceptTcpClient(); }
                catch { return; }
                ThreadPool.QueueUserWorkItem(HandleClient, client);
            }
        }

        private static void HandleClient(object state)
        {
            TcpClient client = (TcpClient)state;
            try
            {
                client.NoDelay = true;
                client.LingerState = new LingerOption(true, 5);
                NetworkStream net = client.GetStream();
                net.ReadTimeout = 10000;
                net.WriteTimeout = 60000;

                string line = ReadLine(net);
                if (line == null || line.Length == 0) return;

                string[] parts = line.Split(' ');
                if (parts.Length < 2) return;
                string method = parts[0].ToUpperInvariant();

                Dictionary<string, string> headers = ReadHeaders(net);
                byte[] requestBody = ReadBody(net, headers);

                string path = parts[1];
                int q = path.IndexOf('?');
                if (q >= 0) path = path.Substring(0, q);
                path = Uri.UnescapeDataString(path);
                if (path.Length == 0 || path == "/") path = "/index.html";

                if (string.Equals(path, HealthPath, StringComparison.OrdinalIgnoreCase))
                {
                    byte[] info = Encoding.UTF8.GetBytes(
                        "{\"app\":\"homework-tracker\",\"launcher\":1,\"webdav\":true}");
                    WriteResponse(net, "200 OK", "application/json; charset=utf-8", info, method == "HEAD", null);
                }
                else if (string.Equals(path, WebdavPath, StringComparison.OrdinalIgnoreCase))
                {
                    HandleWebdav(net, method, headers, requestBody);
                }
                else
                {
                    string status;
                    string mime;
                    byte[] body;

                    if (Files.TryGetValue(path, out body))
                    {
                        status = "200 OK";
                        mime = MimeOf(path);
                    }
                    else if (Path.GetExtension(path).Length == 0)
                    {
                        status = "200 OK";
                        mime = "text/html; charset=utf-8";
                        body = Files["/index.html"];
                    }
                    else
                    {
                        status = "404 Not Found";
                        mime = "text/plain; charset=utf-8";
                        body = Encoding.UTF8.GetBytes("404 Not Found: " + path);
                    }

                    WriteResponse(net, status, mime, body, method == "HEAD", null);
                }

                try { client.Client.Shutdown(SocketShutdown.Both); } catch { }
            }
            catch { }
            finally
            {
                try { client.Close(); } catch { }
            }
        }

        private static Dictionary<string, string> ReadHeaders(Stream net)
        {
            Dictionary<string, string> headers =
                new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            for (int i = 0; i < 200; i++)
            {
                string h = ReadLine(net);
                if (h == null || h.Length == 0) break;
                int colon = h.IndexOf(':');
                if (colon <= 0) continue;
                string key = h.Substring(0, colon).Trim();
                string val = h.Substring(colon + 1).Trim();
                headers[key] = val;
            }
            return headers;
        }

        private static byte[] ReadBody(Stream net, Dictionary<string, string> headers)
        {
            string raw;
            int length;
            if (!headers.TryGetValue("Content-Length", out raw)) return EmptyBody;
            if (!int.TryParse(raw, out length) || length <= 0) return EmptyBody;
            if (length > MaxBodyBytes) length = MaxBodyBytes;

            byte[] body = new byte[length];
            int got = 0;
            while (got < length)
            {
                int n = net.Read(body, got, length - got);
                if (n <= 0) break;
                got += n;
            }
            if (got == length) return body;
            byte[] partial = new byte[got];
            Array.Copy(body, partial, got);
            return partial;
        }

        private static string ReadLine(Stream net)
        {
            StringBuilder sb = new StringBuilder(256);
            int prev = -1;
            for (int i = 0; i < 8192; i++)
            {
                int b = net.ReadByte();
                if (b < 0) return null;
                if (prev == '\r' && b == '\n') return sb.ToString(0, sb.Length - 1);
                sb.Append((char)b);
                prev = b;
            }
            return null;
        }

        private static void WriteResponse(Stream net, string status, string mime, byte[] body,
            bool headOnly, Dictionary<string, string> extra)
        {
            StringBuilder sb = new StringBuilder(256);
            sb.Append("HTTP/1.1 ").Append(status).Append("\r\n");
            sb.Append("Content-Type: ").Append(mime).Append("\r\n");
            sb.Append("Content-Length: ").Append(body.Length).Append("\r\n");
            sb.Append("Accept-Ranges: none\r\n");
            sb.Append("Cache-Control: no-store\r\n");
            if (extra != null)
            {
                foreach (KeyValuePair<string, string> kv in extra)
                {
                    string v = (kv.Value ?? "").Replace("\r", "").Replace("\n", "");
                    sb.Append(kv.Key).Append(": ").Append(v).Append("\r\n");
                }
            }
            sb.Append("Connection: close\r\n\r\n");
            byte[] h = Encoding.ASCII.GetBytes(sb.ToString());
            net.Write(h, 0, h.Length);
            if (!headOnly)
            {
                int sent = 0;
                while (sent < body.Length)
                {
                    int n = Math.Min(64 * 1024, body.Length - sent);
                    net.Write(body, sent, n);
                    sent += n;
                }
            }
            net.Flush();
        }

        private static void HandleWebdav(Stream net, string method,
            Dictionary<string, string> headers, byte[] requestBody)
        {
            if (method != "POST")
            {
                WebdavError(net, "405 Method Not Allowed", "转发接口只接受 POST 请求。");
                return;
            }

            string origin;
            if (headers.TryGetValue("Origin", out origin) && origin.Length > 0 &&
                !string.Equals(origin.TrimEnd('/'), Url.TrimEnd('/'), StringComparison.OrdinalIgnoreCase))
            {
                WebdavError(net, "403 Forbidden", "请求来源不被允许。");
                return;
            }

            string davMethod;
            string encodedUrl;
            if (!headers.TryGetValue("X-Dav-Method", out davMethod) ||
                !headers.TryGetValue("X-Dav-Url", out encodedUrl))
            {
                WebdavError(net, "400 Bad Request", "缺少 X-Dav-Method 或 X-Dav-Url。");
                return;
            }

            string target;
            try { target = Encoding.UTF8.GetString(Convert.FromBase64String(encodedUrl)); }
            catch { WebdavError(net, "400 Bad Request", "X-Dav-Url 不是合法的 Base64。"); return; }

            Uri uri;
            if (!Uri.TryCreate(target, UriKind.Absolute, out uri) ||
                (uri.Scheme != "http" && uri.Scheme != "https"))
            {
                WebdavError(net, "400 Bad Request", "目标地址必须是 http 或 https。");
                return;
            }

            davMethod = davMethod.ToUpperInvariant();
            if (davMethod != "PUT" && davMethod != "GET" && davMethod != "PROPFIND" &&
                davMethod != "MKCOL" && davMethod != "DELETE" && davMethod != "HEAD")
            {
                WebdavError(net, "400 Bad Request", "不支持的 WebDAV 方法：" + davMethod);
                return;
            }

            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(uri);
                req.Method = davMethod;
                req.Timeout = 60000;
                req.ReadWriteTimeout = 120000;
                req.AllowAutoRedirect = true;
                req.KeepAlive = false;
                req.UserAgent = "HomeworkTracker/1.0";
                req.ServicePoint.Expect100Continue = false;

                string auth;
                if (headers.TryGetValue("X-Dav-Auth", out auth) && auth.Length > 0)
                    req.Headers["Authorization"] = "Basic " + auth;

                string depth;
                if (headers.TryGetValue("X-Dav-Depth", out depth) && depth.Length > 0)
                    req.Headers["Depth"] = depth;

                string davType;
                if (!headers.TryGetValue("X-Dav-Content-Type", out davType) || davType.Length == 0)
                    davType = "application/octet-stream";

                if (davMethod == "PUT" || davMethod == "PROPFIND")
                {
                    req.ContentType = davType;
                    req.ContentLength = requestBody.Length;
                    using (Stream up = req.GetRequestStream())
                    {
                        up.Write(requestBody, 0, requestBody.Length);
                    }
                }

                RelayWebdavResponse(net, req);
            }
            catch (Exception ex)
            {
                WebdavError(net, "502 Bad Gateway", "连接 WebDAV 服务器失败：" + ex.Message);
            }
        }

        private static void RelayWebdavResponse(Stream net, HttpWebRequest req)
        {
            HttpWebResponse resp = null;
            try
            {
                resp = (HttpWebResponse)req.GetResponse();
            }
            catch (WebException wex)
            {
                resp = wex.Response as HttpWebResponse;
                if (resp == null)
                {
                    WebdavError(net, "502 Bad Gateway", "连接 WebDAV 服务器失败：" + wex.Message);
                    return;
                }
            }

            using (resp)
            {
                byte[] payload;
                using (Stream down = resp.GetResponseStream())
                using (MemoryStream ms = new MemoryStream())
                {
                    if (down != null) down.CopyTo(ms);
                    payload = ms.ToArray();
                }

                string mime = resp.ContentType;
                if (string.IsNullOrEmpty(mime)) mime = "application/octet-stream";

                Dictionary<string, string> extra = new Dictionary<string, string>();
                extra["X-Dav-Status"] = ((int)resp.StatusCode).ToString();
                extra["X-Dav-Status-Text"] = resp.StatusDescription ?? "";

                WriteResponse(net, "200 OK", mime, payload, false, extra);
            }
        }

        private static void WebdavError(Stream net, string status, string message)
        {
            byte[] body = Encoding.UTF8.GetBytes(message);
            Dictionary<string, string> extra = new Dictionary<string, string>();
            extra["X-Dav-Status"] = "0";
            WriteResponse(net, status, "text/plain; charset=utf-8", body, false, extra);
        }

        private static string MimeOf(string path)
        {
            string ext = Path.GetExtension(path).ToLowerInvariant();
            switch (ext)
            {
                case ".html": return "text/html; charset=utf-8";
                case ".js": return "text/javascript; charset=utf-8";
                case ".css": return "text/css; charset=utf-8";
                case ".json": return "application/json; charset=utf-8";
                case ".svg": return "image/svg+xml";
                case ".png": return "image/png";
                case ".jpg":
                case ".jpeg": return "image/jpeg";
                case ".ico": return "image/x-icon";
                case ".woff": return "font/woff";
                case ".woff2": return "font/woff2";
                default: return "application/octet-stream";
            }
        }

        internal static void OpenBrowser()
        {
            try
            {
                Process.Start(new ProcessStartInfo(Url) { UseShellExecute = true });
            }
            catch
            {
                MessageBox.Show("没能自动打开浏览器，请手动在浏览器地址栏输入：\r\n\r\n" + Url,
                    AppName, MessageBoxButtons.OK, MessageBoxIcon.Information);
            }
        }

        private static void Fatal(string message)
        {
            MessageBox.Show(message, AppName, MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    internal static class TrayUi
    {
        private static NotifyIcon _icon;

        internal static void Show()
        {
            ContextMenuStrip menu = new ContextMenuStrip();
            menu.Items.Add("打开作业统计工具", null, delegate { Program.OpenBrowser(); });
            menu.Items.Add("复制访问地址", null, delegate
            {
                try { Clipboard.SetText(Program.Url); } catch { }
            });
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("退出", null, delegate { Quit(); });

            _icon = new NotifyIcon();
            _icon.Icon = SystemIcons.Application;
            _icon.Text = Program.AppName;
            _icon.ContextMenuStrip = menu;
            _icon.Visible = true;
            _icon.DoubleClick += delegate { Program.OpenBrowser(); };

            _icon.BalloonTipTitle = Program.AppName + " 已启动";
            _icon.BalloonTipText = "浏览器窗口关闭后本程序仍在后台运行，" +
                                   "可从这个图标重新打开或退出。";
            _icon.ShowBalloonTip(4000);
        }

        private static void Quit()
        {
            DialogResult r = MessageBox.Show(
                "退出后浏览器里的页面将无法继续使用，确定要退出吗？\r\n\r\n" +
                "（数据已保存在本机，下次启动仍在。）",
                Program.AppName, MessageBoxButtons.OKCancel, MessageBoxIcon.Question);
            if (r != DialogResult.OK) return;

            _icon.Visible = false;
            _icon.Dispose();
            Application.Exit();
        }
    }
}
