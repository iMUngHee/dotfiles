-- Shared by the headless specs in this folder. A spec calls T.report() last.
local T = {}

local results = { pass = 0, fail = {} }

function T.case(name, fn)
  local ok, err = xpcall(fn, debug.traceback)
  if ok then
    results.pass = results.pass + 1
    print("ok " .. name)
  else
    table.insert(results.fail, name .. "\n" .. tostring(err))
  end
end

function T.eq(got, want, what)
  if not vim.deep_equal(got, want) then
    error(string.format("%s\n  want: %s\n  got:  %s", what or "mismatch", vim.inspect(want), vim.inspect(got)), 2)
  end
end

---A new empty directory, with symlinks resolved.
function T.tmpdir()
  local d = vim.fn.tempname()
  vim.fn.mkdir(d, "p")
  return vim.fs.normalize(vim.fn.resolve(d))
end

function T.write(path, data)
  local f = assert(io.open(path, "wb"))
  f:write(data)
  f:close()
end

---Prints ALL PASS and exits 0, or lists the failures and exits 1.
function T.report()
  if #results.fail == 0 then
    print(string.format("ALL PASS (%d)", results.pass))
    os.exit(0)
  end
  for _, f in ipairs(results.fail) do
    print("FAIL " .. f)
  end
  print(string.format("%d passed, %d failed", results.pass, #results.fail))
  os.exit(1)
end

return T
