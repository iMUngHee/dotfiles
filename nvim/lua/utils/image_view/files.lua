-- Picture files of a folder, and the folders for decoded pixels.
local M = {}

local RASTER = { "png", "jpg", "jpeg", "gif", "webp", "bmp", "tif", "tiff", "heic", "heif", "avif", "ico" }

---@alias ImageView.Folder
---| "cache" # on the disk, for whole pictures
---| "run"   # in memory on Linux, for the visible parts that follow each other quickly

local FOLDERS = { cache = "image-view", run = "nvim-image-view" }
local OWNER_ONLY = tonumber("700", 8)

---@param kind ImageView.Folder
local function base_dir(kind)
  -- Without this folder, as on macOS and Windows, "run" is a new one on the disk for each session, where
  -- nothing would find what a crash has left.
  if not vim.env.XDG_RUNTIME_DIR then
    kind = "cache"
  end
  return vim.fs.joinpath(vim.fn.stdpath(kind), FOLDERS[kind])
end

---Folder of this Neovim.
---@param kind ImageView.Folder
---@return string
function M.own_dir(kind)
  return vim.fs.joinpath(base_dir(kind), tostring(vim.fn.getpid()))
end

function M.make_dirs()
  for kind in pairs(FOLDERS) do
    vim.fn.mkdir(M.own_dir(kind), "p", OWNER_ONLY)
  end
end

function M.remove_all()
  for kind in pairs(FOLDERS) do
    vim.fs.rm(M.own_dir(kind), { recursive = true, force = true })
  end
end

---Removes the files of one picture.
---@param id integer their names start with it
function M.remove(id)
  for kind in pairs(FOLDERS) do
    for name in vim.fs.dir(M.own_dir(kind)) do
      if vim.startswith(name, id .. "-") then
        vim.fs.rm(vim.fs.joinpath(M.own_dir(kind), name), { force = true })
      end
    end
  end
end

---A session that crashed leaves its decoded pictures behind.
function M.remove_leftovers()
  for kind in pairs(FOLDERS) do
    for name in vim.fs.dir(base_dir(kind)) do
      local pid = tonumber(name)
      if pid and not vim.uv.kill(pid, 0) then
        vim.fs.rm(vim.fs.joinpath(base_dir(kind), name), { recursive = true, force = true })
      end
    end
  end
end

---Absolute path with forward slashes. Dollar signs and tildes are part of a name.
---@param path string
---@return string
function M.absolute(path)
  return vim.fs.normalize(vim.fn.fnamemodify(path, ":p"), { plain = true })
end

---@param path string
---@return string extension in lower case
function M.extension(path)
  return (path:match("%.([^./\\]+)$") or ""):lower()
end

---Whether a file opens as a picture. An SVG opens as text.
---@param path string
---@return boolean
function M.is_picture(path)
  return vim.list_contains(RASTER, M.extension(path))
end

---Pictures in the folder of `path` in the order a file manager shows them.
---@param path string
---@return string[] names
function M.siblings(path)
  local names = {}
  for name, kind in vim.fs.dir(vim.fs.dirname(path)) do
    if kind ~= "directory" and (M.is_picture(name) or M.extension(name) == "svg") then
      names[#names + 1] = name
    end
  end
  local function sort_key(name)
    return (name:lower():gsub("%d+", function(digits)
      return ("%012d"):format(tonumber(digits))
    end))
  end
  table.sort(names, function(a, b)
    local ka, kb = sort_key(a), sort_key(b)
    return ka == kb and a < b or ka < kb
  end)
  return names
end

---Name patterns that match the extensions in any case, such as *.[jJ][pP][gG].
---@return string[]
function M.patterns()
  return vim.tbl_map(function(ext)
    return "*." .. ext:gsub("%a", function(letter)
      return ("[%s%s]"):format(letter, letter:upper())
    end)
  end, RASTER)
end

return M
