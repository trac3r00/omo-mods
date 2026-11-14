use framework "Foundation"
use scripting additions

on open location incoming
	my openFileURL(incoming)
end open location

-- Also callable without installing a URL handler: osascript omo-open.applescript <URL>
on run arguments
	if (count of arguments) is 1 then my openFileURL(item 1 of arguments)
end run

on openFileURL(incoming)
	set components to current application's NSURLComponents's componentsWithString:incoming
	if components is missing value then error "Invalid file URL"
	set urlScheme to (components's |scheme|()) as text
	if urlScheme is not "omo-open" then error "Expected omo-open URL"
	set hostname to components's |host|()
	if hostname is not missing value and (hostname as text) is not "" then error "Only local absolute paths are supported"
	set filePath to components's |path|() as text
	if filePath does not start with "/" then error "Expected an absolute file path"
	set urlQuery to components's |query|()
	set urlFragment to components's |fragment|()
	if urlQuery is not missing value or urlFragment is not missing value then error "Encode query and fragment characters in the path"
	set cli to (system attribute "HOME") & "/.local/bin/herdr-app"
	-- Herdr delivers mod commands only to shown copies. Reveal before dispatch.
	do shell script (quoted form of cli) & " do layout.select " & quoted form of "{\"stack\":\"panel-body\",\"child\":\"files\"}"
	do shell script (quoted form of cli) & " do layout.show " & quoted form of "{\"id\":\"panel\"}"
	do shell script (quoted form of cli) & " do " & quoted form of ("omo-files.open:" & filePath)
end openFileURL
